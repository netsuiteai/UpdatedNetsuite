const express = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../auth');
const { getAuthHeader } = require('../netsuite');
const XLSX = require('xlsx');
const Anthropic = require("@anthropic-ai/sdk");

// Initialize Anthropic client
const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

// Import Anthropic tools
const { netsuiteTools, callYourNetSuiteAPI } = require('./anthropicTools');

const {
  fetchAllInventoryItemIds,
  fetchInventoryItemById,
  generateCostGraphBase64,
  itemsToHtmlTable,
  toItemRowObj,
  parseCost,
} = require('./inventoryRoutes');

const {
  getCustomerData,
  getAllCustomers,
  searchCustomerByName,
  generateOverdueGraphBase64,
  getAbbottCustomerData,
  getConsolDaysOverdueForAll,
} = require('./customerRoutes');

const {
  getAllSalesOrders,
  salesOrderToRowObj,
  salesOrdersToHtmlTable,
  getSalesOrderById,
} = require('./Sales');

const {
  getAllWorkOrders,
  workOrderToRowObj,
  workOrdersToHtmlTable,
  getWorkOrderById,
  getMultipleWorkOrders,
} = require('./WorkOrder');

const {
  createSalesOrder,
  parseSalesOrderMessage,
  validateSalesOrderData,
  enrichSalesOrderData,
  lookupCustomerId,
  lookupItemId,
  suggestItemNames,
  validateItemName,
} = require('./salesordercreate');

const router = express.Router();

// Import shared cache
const { userCache } = require('../cache');

// ---- utilities ----
function safe(val, fallback = '-') {
  return val !== undefined && val !== null && val !== '' ? val : fallback;
}

// Build a single customer row object compatible with HTML table rendering
function customerToRowObj(c) {
  const defaultAddress = (() => {
    if (!c.defaultAddress) return '-';
    if (typeof c.defaultAddress === 'string') return c.defaultAddress;
    const a = c.defaultAddress;
    if (a.address1 || a.city || a.state || a.zip || a.country) {
      return `${a.address1 || ''}, ${a.city || ''}, ${a.state || ''} ${a.zip || ''}, ${a.country || ''}`.trim();
    }
    return '-';
  })();

  return {
    id: safe(c.id ?? c.internalId),
    entityId: safe(c.entityId),
    companyName: safe(c.companyName),
    email: safe(c.email),
    phone: safe(c.phone),
    defaultAddress,
    subsidiary: safe(c.subsidiary?.refName),
    status: safe(c.status),
    currency: safe(c.currency?.refName),
    customForm: safe(c.customForm?.refName),
    dateCreated: c.dateCreated ? new Date(c.dateCreated).toLocaleDateString() : '-',
    lastModifiedDate: c.lastModifiedDate ? new Date(c.lastModifiedDate).toLocaleDateString() : '-',
    balance: safe(c.balance),
    creditHold: safe(c.creditHoldOverride?.refName),
    consolDaysOverdue: safe(c.consolDaysOverdue),
  };
}

// customersToHtmlTable() - now delegated to imported helpers from routes (already updated)
function customersToHtmlTable(rows) {
  return require('./customerRoutes').customersToHtmlTable(rows);
}

// Helper function to directly query SuiteQL API
async function querySuiteQLDirect(query) {
  const url = `https://${process.env.ACCOUNT_ID_URL.toLowerCase()}.suitetalk.api.netsuite.com/services/rest/query/v1/suiteql`;
  const headers = {
    ...getAuthHeader(url, 'POST'),
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'Prefer': 'transient',
  };
  const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ q: query }) });
  const data = await resp.json();
  if (!resp.ok) throw new Error(`SuiteQL error: ${JSON.stringify(data)}`);
  return data;
}

router.post('/api/chat', requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id || 1;
    const { message = '' } = req.body;
    const trimmed = message.trim().replace(/\.$/, '');

    // Check cache first
    if (!userCache.has(userId)) {
      userCache.set(userId, new Map());
    }
    const userQuestionCache = userCache.get(userId);
    if (userQuestionCache.has(trimmed)) {
      const cachedReply = userQuestionCache.get(trimmed);
      // Still store the user message and assistant reply for consistency
      await pool.query(
        'INSERT INTO messages (user_id, content, role) VALUES ($1, $2, $3)',
        [userId, message, 'user']
      );
      await pool.query(
        'INSERT INTO messages (user_id, content, role) VALUES ($1, $2, $3)',
        [userId, cachedReply, 'assistant']
      );
      return res.json({ reply: cachedReply });
    }

    // Store user message
    await pool.query(
      'INSERT INTO messages (user_id, content, role) VALUES ($1, $2, $3)',
      [userId, message, 'user']
    );

    // PRIMARY: Use Anthropic Claude to handle ALL messages
    // This allows Claude to answer general NetSuite questions and use tools when needed
    let reply;

    try {
      // Step 1: Ask Claude what to do with tools available
      const response = await anthropic.messages.create({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 1024,
        system: `You are Quantm, a helpful NetSuite assistant. Answer in PARAGRAPH FORM - NO tables, NO markdown, NO pipes |, NO bold **. List items as numbered paragraphs.

Your role is to assist users with:
- Managing customers (view, search, create)
- Managing inventory/items (view, search, list)
- Creating and viewing sales orders
- Creating and viewing work orders
- Answering general questions about NetSuite concepts

When a user asks about NetSuite data, use tools and summarize in readable paragraphs with emojis.

Always be friendly, concise, helpful. Use emojis, numbered lists, but NO table format or pipes.`,
        tools: netsuiteTools,
        messages: [{ role: "user", content: message }]
      });

      console.log('[AI] Initial Claude response:', JSON.stringify(response, null, 2));

      // Step 2: Check if Claude wants to call a tool
      if (response.stop_reason === "tool_use") {
        const toolCall = response.content.find(b => b.type === "tool_use");
        if (toolCall) {
          console.log("Claude wants to call:", toolCall.name);
          console.log("With parameters:", toolCall.input);

          // Step 3: Call the NetSuite API
          const netsuiteResult = await callYourNetSuiteAPI(toolCall.name, toolCall.input);
          console.log('[API] NetSuite tool result:', JSON.stringify(netsuiteResult, null, 2));

          // Step 4: Send result back to Claude to format nicely
          const finalResponse = await anthropic.messages.create({
            model: "claude-haiku-4-5-20251001",
            max_tokens: 1024,
            tools: netsuiteTools,
            messages: [
              { role: "user", content: message },
              { role: "assistant", content: [{ type: "tool_use", id: toolCall.id, name: toolCall.name, input: toolCall.input }] },
              {
                role: "user",
                content: [{
                  type: "tool_result",
                  tool_use_id: toolCall.id,
                  content: [{ type: "text", text: JSON.stringify(netsuiteResult) }]
                }]
              }
            ]
          });

          console.log('[AI] Final Claude response:', JSON.stringify(finalResponse, null, 2));
          reply = finalResponse.content[0].text.replace(/\*\*(.*?)\*\*/g, '$1').replace(/\|/g, '').replace(/^\|*\s*/gm, '').replace(/\n\s*\|\s*/g, '\n');
        }
      } else {
        // Claude didn't use a tool, return its text response (for general questions)
        const textContent = response.content.find(b => b.type === "text");
        if (textContent) {
          reply = textContent.text.replace(/\*\*(.*?)\*\*/g, '$1').replace(/\|/g, '').replace(/^\|*\s*/gm, '').replace(/\n\s*\|\s*/g, '\n');
        }
      }

      // Cache and return the reply
      if (userQuestionCache.size >= 8) {
        const firstKey = userQuestionCache.keys().next().value;
        userQuestionCache.delete(firstKey);
      }
      userQuestionCache.set(trimmed, reply);

      await pool.query(
        'INSERT INTO messages (user_id, content, role) VALUES ($1, $2, $3)',
        [userId, reply, 'assistant']
      );

      return res.json({ reply });
    } catch (error) {
      console.error('Anthropic API error:', error);
      // If Claude fails, fall back to pattern matching
    }

    // FALLBACK: Use existing pattern matching for specific operations
    // (This runs only if Claude fails)
    reply = "Sorry, I couldn't understand that. Could you rephrase your question?";

    // ---- customer intent detection ----
    const hasCustomerWord = /\bcustomers?\b/i.test(trimmed);

    // e.g., "customer 123", "show customer 42", "get customer 1"
    const isCustomerIdQuery = /(customer|show customer|get customer)\s+(\d+)\b/i.test(trimmed);

    // e.g., "customer Acme", "show customer Foo Ltd" (but don't treat 'list' or 'all' as names)
    const isCustomerNameQuery = /(customer|show customer|get customer)\s+(?!list\b|all\b)([A-Za-z].+)/i.test(trimmed);

    // explicit list patterns OR any mention of "customer(s)" that is NOT id or name query
    const wantsListAll =
      /\b(customers?\s*list|list\s*all\s*customers?|show\s*all\s*customers?|get\s*all\s*customers?|all\s*customers?)\b/i.test(trimmed) ||
      (hasCustomerWord && !isCustomerIdQuery && !isCustomerNameQuery);

    // quick greeters
    if (/^(hi|hello|hey|how are you|what's up|good morning|good afternoon|good evening)/i.test(message)) {
      reply = "Hi! I'm Quantm, how can I help you today?";
    } else if (/^(bye|goodbye|see you|take care)/i.test(message)) {
      reply = "Goodbye! Have a great day!";
} else if (/^(thank you|thanks)/i.test(message)) {
  reply = "You're welcome!";
}
    // ----- Exit Sales Order -----
    else if (/exit\s+sales?\s+order/i.test(trimmed)) {
      // Clear the sales order state if it exists
      const userState = userCache.get(userId);
      if (userState?.has('salesOrderState')) {
        userState.delete('salesOrderState');
      }
      reply = "Sales order creation has been exited. You can start a new one anytime by saying 'create sales order'.";
    }
    // ----- Create Sales Order (Step-by-Step) -----
    else if (/create\s+(a\s+)?sales?\s+order/i.test(trimmed)) {
      // Initialize sales order state for the user
      if (!userCache.has(userId)) {
        userCache.set(userId, new Map());
      }
      const userState = userCache.get(userId);

      // Initialize sales order process state
      console.log(`[SALES ORDER] Starting new sales order creation for user ${userId}`);
      userState.set('salesOrderState', {
        step: 'ask_customer_name',
        customerName: null,
        customerId: null,
        numItems: null,
        items: [],
        currentItemIndex: 0,
        currentItemName: null
      });

      reply = "Let's create a sales order! Please provide the customer name first.";

      // Store the reply and return
      await pool.query(
        'INSERT INTO messages (user_id, content, role) VALUES ($1, $2, $3)',
        [userId, reply, 'assistant']
      );
      return res.json({ reply });
    }

    // Handle ongoing sales order creation process
    const userState = userCache.get(userId);
    let salesOrderState = userState?.get('salesOrderState');

    if (salesOrderState) {
      // Check if the message is an intent query, if so, clear the state to allow intent handling
      if (/sales order \d+/i.test(trimmed) || /item name of item id \d+/i.test(trimmed) || /base unit for item \d+/i.test(trimmed) || /graph.*cost/i.test(trimmed) || /customer details/i.test(trimmed) || /details of customer/i.test(trimmed) || /customers with/i.test(trimmed) || /customers who have/i.test(trimmed) || /customer details whose/i.test(trimmed) || /abbott/i.test(trimmed) || /^select/i.test(trimmed) || /top \d+ customers/i.test(trimmed) || /customer with (maximum|highest|max|minimum|lowest|min)/i.test(trimmed)) {
        userState.delete('salesOrderState');
        salesOrderState = null;
      }
    }

    if (salesOrderState) {
      let handled = false;

      if (salesOrderState.step === 'ask_customer_name') {
        // User provided customer name, verify it exists
        const customerName = trimmed.trim();
        if (!customerName) {
          reply = "Please provide a valid customer name.";
        } else if (/^\d+$/.test(customerName)) {
          reply = "Customer name cannot contain only digits. Please restart the sales order creation process.";
          userState.delete('salesOrderState');
        } else {
          try {
            console.log(`[SALES ORDER] Customer "${customerName}" lookup result:`, customerId);
            const customerId = await lookupCustomerId(customerName);
            if (customerId) {
              salesOrderState.customerName = customerName;
              salesOrderState.customerId = customerId;
              salesOrderState.step = 'ask_num_items';
              console.log(`[SALES ORDER] Customer validated. Moving to num_items step.`);
              reply = `✅ Customer "${customerName}" found! How many items would you like to add to the sales order?`;
              reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
            } else {
              reply = `❌ Customer "${customerName}" not found. Please provide a valid customer name.`;
              reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
              userState.delete('salesOrderState');
            }
          } catch (err) {
            reply = `❌ Error verifying customer: ${err.message}`;
          }
        }
        handled = true;
      } else if (salesOrderState.step === 'ask_num_items') {
        // User provided number of items
        const numItems = parseInt(trimmed);
        if (isNaN(numItems) || numItems <= 0 || numItems > 50) {
          reply = "Please provide a valid number of items (1-50).";
          reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
        } else {
          salesOrderState.numItems = numItems;
          salesOrderState.step = 'collect_item_name';
          salesOrderState.currentItemIndex = 0;
    reply = `Great! Now please provide the name for item 1.`;
    reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
        }
        handled = true;
      } else if (salesOrderState.step === 'collect_item_name') {
        // User provided item name
        const itemName = trimmed.trim();
        if (!itemName) {
          reply = "Please provide a valid item name.";
          reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
        } else {
          try {
            console.log(`[SALES ORDER] Validating item "${itemName}"...`);
              const result = await validateItemName(itemName);
            if (result.status === "FOUND") {
            salesOrderState.currentItemName = result.item;
              salesOrderState.step = 'collect_item_quantity';
              console.log(`[SALES ORDER] Item "${result.item}" validated. Now collecting quantity.`);
              reply = `✅ Item "${result.item}" found! Now please provide the quantity for this item.`;
              reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
            } else if (result.status === "SUGGESTIONS") {
              reply = `❌ Item "${itemName}" not found.\n\nDid you mean:\n${result.suggestions.map((item, i) => `${i + 1}. ${item}`).join('\n')}\n\nPlease type the exact item name.`;
              reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
            } else {
              reply = "❌ Item not found. No similar items available.\nPlease check the item name and try again.";
              reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
            }
          } catch (err) {
            reply = `❌ Error verifying item: ${err.message}`;
            reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
          }
        }
        handled = true;
      } else if (salesOrderState.step === 'collect_item_quantity') {
        // User provided item quantity
        const quantity = parseInt(trimmed);
        if (isNaN(quantity) || quantity <= 0) {
          reply = "Please provide a valid quantity (positive number).";
          reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
        } else {
          // Assume rate is 0 or handle separately if needed; for now, set to 0 as per "create sales order as before"
          const rate = 0; // Default rate, can be adjusted
          salesOrderState.items.push({ itemName: salesOrderState.currentItemName, quantity, rate });
          salesOrderState.currentItemIndex++;
          salesOrderState.currentItemName = null;

          if (salesOrderState.currentItemIndex < salesOrderState.numItems) {
            salesOrderState.step = 'collect_item_name';
            reply = `✅ Item ${salesOrderState.currentItemIndex} added! Now please provide the name for item ${salesOrderState.currentItemIndex + 1}.`;
            reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
          } else {
            // All items collected, validate and create order
            salesOrderState.step = 'validate_and_create';
            try {
              // Validate items exist (already done, but double-check)
            console.log(`[SALES ORDER] Final validation - Enriching ${salesOrderState.items.length} items for customer ${salesOrderState.customerId}`);
              const enrichedItems = [];
              for (const item of salesOrderState.items) {
                const itemId = await lookupItemId(item.itemName);
                if (!itemId) {
                  throw new Error(`Item "${item.itemName}" not found.`);
                }
                enrichedItems.push({
                  itemId,
                  quantity: item.quantity,
                  rate: item.rate
                });
              }

            console.log(`[SALES ORDER] Calling NetSuite API with customerId: ${salesOrderState.customerId}, items:`, enrichedItems);
              // Create the sales order
              const result = await createSalesOrder(salesOrderState.customerId, enrichedItems);
              console.log(`[SALES ORDER] NetSuite createSalesOrder result:`, result);
              if (result.success) {
                reply = `✅ Sales order created successfully! Order ID: ${result.orderId}\n📍 Location: <a href="${result.location}" target="_blank">${result.location}</a>`;
                reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
                // Clear the sales order state
                userState.delete('salesOrderState');
              } else {
                reply = `❌ Failed to create sales order: ${result.error}`;
                reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
                // Clear the sales order state on failure
                userState.delete('salesOrderState');
              }
            } catch (err) {
              reply = `❌ Error processing sales order: ${err.message}`;
              reply += "\n\n<a href='#' onclick='exitSalesOrder()'>Exit Sales Order Creation</a>";
              // Clear the sales order state on error
              userState.delete('salesOrderState');
            }
          }
        }
        handled = true;
      }

      if (handled) {
        // Store the reply and return
        await pool.query(
          'INSERT INTO messages (user_id, content, role) VALUES ($1, $2, $3)',
          [userId, reply, 'assistant']
        );
        return res.json({ reply });
      }
    }

    else if (/customer details of|customer details for|details of customer|and customer details of|and customer details for|and details of customer|multiple companies like/i.test(trimmed)) {
  // Handle multiple customer queries in one message using SuiteQL, supporting various phrasings
  const regex = /(customer details of|customer details for|details of customer|and customer details of|and customer details for|and details of customer)\s+(?:multiple companies like\s+)?(.+?)(?=\s+(customer details of|customer details for|details of customer|and customer details of|and customer details for|and details of customer)|$)/gi;
  const matches = [];
  let match;
  while ((match = regex.exec(trimmed)) !== null) {
    const companies = match[2].trim().split(/\s+and\s+|,\s*/).map(c => c.trim()).filter(c => c);
    matches.push(...companies);
  }

  if (matches.length > 0) {
const allItems = [];
  const companyErrors = [];
    for (const company of matches) {
      try {
        const query = `SELECT id, companyname, email, overduebalancesearch, consolbalancesearch FROM customer WHERE companyname LIKE '%${company}%'`;
        const data = await querySuiteQLDirect(query);
        console.log('[API] SuiteQL response:', JSON.stringify(data, null, 2));
        const items = data.items;
        if (items && items.length > 0) {
          // Take first match for simplicity
          allItems.push(items[0]);
        } else {
          companyErrors.push(`No customer found with company name containing: ${company}.`);
        }
      } catch (err) {
        companyErrors.push(`Failed to execute SuiteQL query for ${company}: ${err.message}`);
      }
    }
    if (allItems.length > 0) {
      // Create table
      let table = '<table border="1"><tr><th>Customer ID</th><th>Company Name</th><th>Email</th><th>Overdue Balance</th><th>Consolidated Balance</th></tr>';
      allItems.forEach(item => {
        table += `<tr>
          <td>${safe(item.id)}</td>
          <td>${safe(item.companyname)}</td>
          <td>${safe(item.email)}</td>
          <td>${safe(item.overduebalancesearch)}</td>
          <td>${safe(item.consolbalancesearch)}</td>
        </tr>`;
      });
      table += '</table>';
      // Prepare XLSX data
      const xlsxData = allItems.map(item => ({
        'Customer ID': safe(item.id),
        'Company Name': safe(item.companyname),
        'Email': safe(item.email),
        'Overdue Balance': safe(item.overduebalancesearch),
        'Consolidated Balance': safe(item.consolbalancesearch)
      }));
      const ws = XLSX.utils.json_to_sheet(xlsxData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Customers');
      const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      const base64 = buffer.toString('base64');
      reply = `📋 Customer Details (${allItems.length} found):\n\n${table}\n\n<button onclick="const a = document.createElement('a'); a.href='data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64}'; a.download='customer_details.xlsx'; a.click();" style="background-color: #004d40; color: white;">Download XLSX</button>`;
      if (errors.length) {
        reply += '\n\nErrors:\n' + errors.join('\n');
      }
    } else {
      reply = 'No customers found.' + (errors.length ? '\n\nErrors:\n' + errors.join('\n') : '');
    }
  }
} else if (/abbott/i.test(message)) {
  // Use SuiteQL for Abbott queries
  const query = "select companyname,email,overduebalancesearch,consolbalancesearch from customer where companyname LIKE '%Abbott%'";
  try {
    const data = await querySuiteQLDirect(query);
    const items = data.items;
    if (items && items.length > 0) {
      reply = items.map(item =>
        Object.entries(item).filter(([key]) => key !== 'links').map(([key, value]) => {
          let displayKey = key;
          if (key === 'overduebalancesearch') displayKey = 'Overdue Balance';
          if (key === 'consolbalancesearch') displayKey = 'Consolidated Balance';
          if (key === 'companyname') displayKey = 'Company Name';
          if (key === 'email') displayKey = 'Email';
          return `${displayKey}: ${value}`;
        }).join('\n')
      ).join('\n\n');
    } else {
      reply = 'No data found for Abbott Inc.';
    }
  } catch (err) {
    reply = `Failed to execute query: ${err.message}`;
  }
} else if (/^select/i.test(trimmed)) {
  // Treat as SuiteQL query
  try {
    const data = await querySuiteQLDirect(trimmed);
    const items = data.items;
    if (items && items.length > 0) {
      reply = items.map(item =>
        Object.entries(item).filter(([key]) => key !== 'links').map(([key, value]) => `${key}: ${value}`).join('\n')
      ).join('\n\n');
    } else {
      reply = 'No results found.';
    }
  } catch (err) {
    reply = `Failed to execute query: ${err.message}`;
  }
} else if (/customers?\s+with\s+(.+)\s+(greater than|more than|above|exceeding|over|less than|below|lesser than|equal to)\s+(.+)/i.test(trimmed)) {
  // Handle queries like "customers with days overdue greater than 5" or "customers with days overdue lesser than 10 days"
  const match = trimmed.match(/customers?\s+with\s+(.+)\s+(greater than|more than|above|exceeding|over|less than|below|lesser than|equal to)\s+(.+)/i);
  const fieldStr = match[1].trim().toLowerCase();
  let op;
  if (['greater than', 'more than', 'above', 'exceeding', 'over'].includes(match[2])) op = '>';
  else if (['less than', 'below', 'lesser than'].includes(match[2])) op = '<';
  else if (match[2] === 'equal to') op = '=';
  const value = parseFloat(match[3].trim());
  const fieldMap = {
    'overdue balance': 'overduebalancesearch',
    'balance': 'overduebalancesearch',
    'consolidated balance': 'consolbalancesearch',
    'days overdue': 'daysoverduesearch',
    'overdue days': 'daysoverduesearch',
    'payment delay': 'daysoverduesearch',
  };
  const field = fieldMap[fieldStr];
  if (!field) {
    reply = 'Unknown field.';
  } else {
    let selectFields = 'companyname, email, overduebalancesearch, consolbalancesearch';
    if (field === 'daysoverduesearch') {
      selectFields = 'companyname, email, overdueBalanceSearch, daysOverdueSearch';
    }
    const query = `select ${selectFields} from customer where ${field} ${op} ${value}`;
    try {
      const data = await querySuiteQLDirect(query);
      const items = data.items;
      if (items && items.length > 0) {
        reply = `Found ${items.length} customers:\n\n` + items.map(item =>
          Object.entries(item).filter(([key]) => key !== 'links').map(([key, value]) => {
            let displayKey = key;
            if (key === 'overduebalancesearch' || key === 'overdueBalanceSearch') displayKey = 'Overdue Balance';
            if (key === 'consolbalancesearch') displayKey = 'Consolidated Balance';
            if (key === 'daysoverduesearch' || key === 'daysOverdueSearch') displayKey = 'Days Overdue';
            if (key === 'companyname') displayKey = 'Company Name';
            if (key === 'email') displayKey = 'Email';
            return `${displayKey}: ${value}`;
          }).join('\n')
        ).join('\n\n');
      } else {
        reply = 'No customers found matching the criteria.';
      }
    } catch (err) {
      reply = `Failed to execute query: ${err.message}`;
    }
  }
} else if (/(give me|show me|list) customers who have (.+) (greater than|less than|equal to) (.+)/i.test(trimmed)) {
  // Handle queries like "Give me customers who have overdue balance greater than 3000" or "equal to 0"
  const match = trimmed.match(/(give me|show me|list) customers who have (.+) (greater than|less than|equal to) (.+)/i);
  const fieldStr = match[2].trim().toLowerCase();
  let op;
  if (match[3] === 'greater than') op = '>';
  else if (match[3] === 'less than') op = '<';
  else if (match[3] === 'equal to') op = '=';
  const value = parseFloat(match[4].trim());
  const fieldMap = {
    'overdue balance': 'overduebalancesearch',
    'balance': 'overduebalancesearch',
    'consolidated balance': 'consolbalancesearch',
    'days overdue': 'daysoverduesearch',
    'overdue days': 'daysoverduesearch',
    'payment delay': 'daysoverduesearch',
  };
  const field = fieldMap[fieldStr];
  if (!field) {
    reply = 'Unknown field.';
  } else {
    const query = `select companyname, email, overduebalancesearch, consolbalancesearch from customer where ${field} ${op} ${value}`;
    try {
      const data = await querySuiteQLDirect(query);
      const items = data.items;
      if (items && items.length > 0) {
        reply = `Found ${items.length} customers:\n\n` + items.map(item =>
          Object.entries(item).filter(([key]) => key !== 'links').map(([key, value]) => {
            let displayKey = key;
            if (key === 'overduebalancesearch') displayKey = 'Overdue Balance';
            if (key === 'consolbalancesearch') displayKey = 'Consolidated Balance';
            if (key === 'companyname') displayKey = 'Company Name';
            if (key === 'email') displayKey = 'Email';
            return `${displayKey}: ${value}`;
          }).join('\n')
        ).join('\n\n');
      } else {
        reply = 'No customers found matching the criteria.';
      }
    } catch (err) {
      reply = `Failed to execute query: ${err.message}`;
    }
  }
} else if (/customer details whose (.+) is (greater than|less than|equal to) (.+)/i.test(trimmed)) {
  // Handle queries like "Customer details whose overdue balance is greater than 3000"
  const match = trimmed.match(/customer details whose (.+) is (greater than|less than|equal to) (.+)/i);
  const fieldStr = match[1].trim().toLowerCase();
  let op;
  if (match[2] === 'greater than') op = '>';
  else if (match[2] === 'less than') op = '<';
  else if (match[2] === 'equal to') op = '=';
  const value = parseFloat(match[3].trim());
  const fieldMap = {
    'overdue balance': 'overduebalancesearch',
    'balance': 'overduebalancesearch',
    'consolidated balance': 'consolbalancesearch',
    'days overdue': 'daysoverduesearch',
    'overdue days': 'daysoverduesearch',
    'payment delay': 'daysoverduesearch',
  };
  const field = fieldMap[fieldStr];
  if (!field) {
    reply = 'Unknown field.';
  } else {
    const query = `select id, companyname, email, overduebalancesearch, consolbalancesearch from customer where ${field} ${op} ${value}`;
    try {
      const data = await querySuiteQLDirect(query);
      const items = data.items;
      if (items && items.length > 0) {
        // Create custom table for this query
        let table = '<table border="1"><tr><th>Customer ID</th><th>Company Name</th><th>Email</th><th>Overdue Balance</th><th>Consolidated Balance</th></tr>';
        items.forEach(item => {
          table += `<tr>
            <td>${safe(item.id)}</td>
            <td>${safe(item.companyname)}</td>
            <td>${safe(item.email)}</td>
            <td>${safe(item.overduebalancesearch)}</td>
            <td>${safe(item.consolbalancesearch)}</td>
          </tr>`;
        });
        table += '</table>';
        // Prepare XLSX data
        const xlsxData = items.map(item => ({
          'Customer ID': safe(item.id),
          'Company Name': safe(item.companyname),
          'Email': safe(item.email),
          'Overdue Balance': safe(item.overduebalancesearch),
          'Consolidated Balance': safe(item.consolbalancesearch)
        }));
        const ws = XLSX.utils.json_to_sheet(xlsxData);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Customers');
        const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
        const base64 = buffer.toString('base64');
        reply = `📋 Customers with ${fieldStr} ${match[2]} ${value} (Total: ${items.length}):\n\n${table}\n\n<button onclick="const a = document.createElement('a'); a.href='data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64}'; a.download='customers_overdue_balance.xlsx'; a.click();" style="background-color: #004d40; color: white;">Download XLSX</button>`;
      } else {
        reply = 'No customers found matching the criteria.';
      }
    } catch (err) {
      reply = `Failed to execute query: ${err.message}`;
    }
  }

    // ----- Graph requests (inventory) -----
    } else if (/graph/i.test(message) && (/cost|price/i.test(message))) {
      let ids = (message.match(/\b\d+\b/g) || []).map(String);
      if (ids.length === 0) {
        ids = await fetchAllInventoryItemIds();
      }
      const { html, errors } = await generateCostGraphBase64(ids);
      reply = html + (errors?.length ? '\n' + errors.join('') : '');


    } else if (/graph/i.test(message) && /overdue balance/i.test(message)) {
      const { html, errors } = await require('./customerRoutes').generateOverdueGraphBase64();
      reply = html + (errors.length ? '\n' + errors.join('') : '');



      const op = filterMatch ? (['greater', 'above'].includes(filterMatch[1].toLowerCase()) ? 'gt' : 'lt') : null;
      const value = filterMatch ? parseFloat(filterMatch[3]) : null;
      const ids = await fetchAllInventoryItemIds();

const rows = [];
  const fetchErrors = [];
      for (const id of ids) {
        try {
          const item = await fetchInventoryItemById(id);
          const cost = parseCost(item.cost);
          if (!op || (op === 'gt' && cost > value) || (op === 'lt' && cost < value)) {
            rows.push(toItemRowObj(item));
          }
        } catch (e) {
          errors.push(`❌ ${e.message}\n`);
        }
      }

      const filterText = op ? ` with cost ${op === 'gt' ? '>' : '<'} ${filterMatch ? (filterMatch[2] || '') + value.toFixed(2) : ''}` : '';
      if (rows.length > 0) {
        const xlsxData = rows;
        const ws = XLSX.utils.json_to_sheet(xlsxData);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Inventory Items');
        const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
        const base64 = buffer.toString('base64');
        reply = `📦 Fetching details for ${rows.length} items${filterText} \n\n` +
                itemsToHtmlTable(rows) +
                `\n\n<button onclick="const a = document.createElement('a'); a.href='data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64}'; a.download='inventory_items.xlsx'; a.click();" style="background-color: #004d40; color: white;">Download XLSX</button>` +
                (errors.length ? '\n' + errors.join('') : '');
      } else {
        reply = `📦 Fetching details for ${rows.length} items${filterText} \n\nNo items found matching the criteria.` +
                (errors.length ? '\n' + errors.join('') : '');
      }

    // ----- Explicit inventory comparisons like: "items greater than 100" -----
    } else if (/items?\s*(greater|less|above|below)\s*(?:than\s*)?([$€£¥]?)(\d+)/i.test(message)) {
      const match = message.match(/items?\s*(greater|less|above|below)\s*(?:than\s*)?([$€£¥]?)(\d+)/i);
      const op = ['greater', 'above'].includes(match[1].toLowerCase()) ? 'gt' : 'lt';
      const value = parseFloat(match[3]);
      const ids = await fetchAllInventoryItemIds();

      const rows = [];
      const errors = [];
      for (const id of ids) {
        try {
          const item = await fetchInventoryItemById(id);
          const cost = parseCost(item.cost);
          if ((op === 'gt' && cost > value) || (op === 'lt' && cost < value)) {
            rows.push(toItemRowObj(item));
          }
        } catch (e) {
          errors.push(`❌ ${e.message}\n`);
        }
      }

      reply = `📦 Fetching details for items with cost ${op === 'gt' ? '>' : '<'} ${(match[2] || '')}${value.toFixed(2)} \n\n` +
              (rows.length ? itemsToHtmlTable(rows) : 'No items found matching the criteria.') +
              (errors.length ? '\n' + errors.join('') : '');

    // ----- Customer by ID (specific + targeted fields for any phrasing) -----
    } else if (isCustomerIdQuery || /(customer)\s+(\d+)\b/i.test(trimmed)) {
      // robustly capture the ID in any phrasing containing "... customer 123"
      const idMatch = trimmed.match(/\bcustomer\s+(\d+)\b/i);
      const customerId = idMatch ? idMatch[1] : null;

      if (!customerId) {
        reply = 'No customer id found.';
      } else {
        const data = await getCustomerData(customerId);
        console.log('[API] Customer data:', JSON.stringify(data, null, 2));

        const defaultAddress = (() => {
          if (!data.defaultAddress) return '-';
          if (typeof data.defaultAddress === 'string') return data.defaultAddress;
          const a = data.defaultAddress;
          if (a.address1 || a.city || a.state || a.zip || a.country) {
            return `${a.address1 || ''}\n${a.city || ''} ${a.state || ''} ${a.zip || ''}\n${a.country || ''}`.trim();
          }
          return '-';
        })();

        // Map lots of phrasings -> a single field each
        const fieldMatchers = [
          // ENTITY ID
          {
            re: /(entity\s*id|entityid)/i,
            get: () => data.entityId ? `🏷️ The entity ID of customer ${data.companyName ?? customerId} is: ${data.entityId}.` : '-'
          },
          // EMAIL
          {
            re: /\b(email|mail)\b/i,
            get: () => data.email ? `📧 The email of customer ${data.companyName ?? customerId} is: ${data.email}.` : '-'
          },
          // PHONE / CONTACT NUMBER
          {
            re: /\b(phone|contact\s*number|phone\s*number|telephone|mobile)\b/i,
            get: () => data.phone ? `📞 The phone of customer ${data.companyName ?? customerId} is: ${data.phone}.` : '-'
          },
          // COMPANY NAME
          {
            re: /\b(company\s*name|company|belongs?\s+to\s+which\s+company)\b/i,
            get: () => data.companyName ? `🏢 The company name of customer ${data.id ?? customerId} is: ${data.companyName}.` : '-'
          },
          // DEFAULT ADDRESS
          {
            re: /\b(default\s*address|address(?:\s*details)?)\b/i,
            get: () => defaultAddress !== '-' ? `🏠 The default address of customer ${data.companyName ?? customerId} is:\n${defaultAddress}` : '-'
          },
          // SUBSIDIARY
          {
            re: /\b(subsidiary|belongs?\s+to\s+which\s+subsidiary)\b/i,
            get: () => data.subsidiary?.refName ? `🏢 The subsidiary of customer ${data.companyName ?? customerId} is: ${data.subsidiary.refName}.` : '-'
          },
          // STATUS
          {
            re: /\bstatus\b/i,
            get: () => data.status ? `📊 The status of customer ${data.companyName ?? customerId} is: ${data.status}.` : '-'
          },
          // CURRENCY
          {
            re: /\b(currency|billed\s+in\s+which\s+currency)\b/i,
            get: () => data.currency?.refName ? `💰 The currency of customer ${data.companyName ?? customerId} is: ${data.currency.refName}.` : '-'
          },
          // CUSTOM FORM / FORM TYPE
          {
            re: /\b(custom\s*form|form\s*type)\b/i,
            get: () => data.customForm?.refName ? `📝 The custom form of customer ${data.companyName ?? customerId} is: ${data.customForm.refName}.` : '-'
          },
          // DATE CREATED
          {
            re: /\b(date\s*created|when\s+was.*created)\b/i,
            get: () => data.dateCreated ? `🗓️ Customer ${data.companyName ?? customerId} was created on ${new Date(data.dateCreated).toLocaleDateString()}.` : '-'
          },
          // LAST MODIFIED
          {
            re: /\b(last\s*modified|when\s+was.*modified)\b/i,
            get: () => data.lastModifiedDate ? `🗓️ Customer ${data.companyName ?? customerId} was last modified on ${new Date(data.lastModifiedDate).toLocaleDateString()}.` : '-'
          },
          // BALANCE
          {
            re: /\b(balance|total\s*balance)\b/i,
            get: () => data.balance ? `💰 The balance of customer ${data.companyName ?? customerId} is: ${data.balance}.` : '-'
          },
          // CREDIT HOLD
          {
            re: /\b(credit\s*hold|credithold)\b/i,
            get: () => data.creditHoldOverride?.refName ? `📊 The credit hold of customer ${data.companyName ?? customerId} is: ${data.creditHoldOverride.refName}.` : '-'
          },
        ];

        // collect all field-specific answers that match the user's phrasing
        const matched = fieldMatchers
          .filter(m => m.re.test(message))
          .map(m => m.get())
          .filter(ans => ans && ans !== '-');

        if (matched.length > 0) {
          reply = matched.join('\n');
        } else {
          // fallback to full details if they didn't specify a field
          reply =
            `📦 Customer: ${safe(data.companyName)}\n\n` +
            `📋 Details:\n` +
            ` 🆔 Customer ID: ${safe(data.id ?? data.internalId)}\n` +
            ` 🏷️ Entity ID: ${safe(data.entityId)}\n` +
            ` 🏢 Company Name: ${safe(data.companyName)}\n` +
            ` 📧 Email: ${safe(data.email)}\n` +
            ` 📞 Phone: ${safe(data.phone)}\n` +
            ` 🏠 Default Address:\n${defaultAddress}\n` +
            ` 🏢 Subsidiary: ${safe(data.subsidiary?.refName)}\n` +
            ` 📊 Status: ${safe(data.status)}\n` +
            ` 💰 Currency: ${safe(data.currency?.refName)}\n` +
            ` 📝 Custom Form: ${safe(data.customForm?.refName)}\n` +
            ` 🗓️ Date Created: ${data.dateCreated ? new Date(data.dateCreated).toLocaleDateString() : '-'}\n` +
            ` 🗓️ Last Modified Date: ${data.lastModifiedDate ? new Date(data.lastModifiedDate).toLocaleDateString() : '-'}\n` +
            ` 💰 Balance: ${safe(data.balance)}\n` +
            ` 📊 Credit Hold: ${safe(data.creditHoldOverride?.refName)}\n`;
        }
      }

    // ----- Top N customers with maximum balance -----
    } else if (/top\s+(\d+)\s+customers?\s+with\s+(maximum|highest|max)\s+balance/i.test(trimmed)) {
      try {
        const match = trimmed.match(/top\s+(\d+)\s+customers?\s+with\s+(maximum|highest|max)\s+balance/i);
        const topN = parseInt(match[1]);
        const query = `SELECT companyname, consolbalancesearch FROM customer ORDER BY consolbalancesearch DESC`;
        const data = await querySuiteQLDirect(query);
        const allItems = data.items || [];
        const items = allItems.slice(0, topN);
        if (items && items.length > 0) {
          reply = `📦 Top ${topN} Customers with Maximum Balance (${items.length} found):\n\n`;
          items.forEach((item, index) => {
            reply += `📋 Customer ${index + 1}:\n` +
                     ` 🏢 Company Name: ${safe(item.companyname)}\n` +
                     ` 💰 Consolidated Balance: ${safe(item.consolbalancesearch)}\n\n`;
          });
        } else {
          reply = 'No customers found.';
        }
      } catch (err) {
        reply = `Failed to execute query: ${err.message}`;
      }

    // ----- Customer with maximum or minimum balance -----
    } else if (/(display\s+)?customer with (maximum|highest|max|minimum|lowest|min) balance/i.test(trimmed)) {
      try {
        const match = trimmed.match(/(maximum|highest|max|minimum|lowest|min)/i);
        const type = match ? match[1].toLowerCase() : 'max';
        const isMax = ['maximum', 'highest', 'max'].includes(type);
        const typeLabel = isMax ? 'Maximum' : 'Minimum';
        const aggFunc = isMax ? 'MAX' : 'MIN';
        const query = `SELECT id, companyname, email, consolbalancesearch FROM customer WHERE consolbalancesearch = (SELECT ${aggFunc}(consolbalancesearch) FROM customer)`;
        const data = await querySuiteQLDirect(query);
        const items = data.items;
        if (items && items.length > 0) {
          reply = `📦 Customers with ${typeLabel} Balance (${items.length} found):\n\n`;
          items.forEach((item, index) => {
            reply += `📋 Customer ${index + 1}:\n` +
                     ` 🆔 Customer ID: ${safe(item.id)}\n` +
                     ` 🏢 Company Name: ${safe(item.companyname)}\n` +
                     ` 📧 Email: ${safe(item.email)}\n` +
                     ` 💰 Consolidated Balance: ${safe(item.consolbalancesearch)}\n\n`;
          });
        } else {
          reply = 'No customers found.';
        }
      } catch (err) {
        reply = `Failed to execute query: ${err.message}`;
      }

    // ----- Customer by name (specific) -----
    } else if (isCustomerNameQuery) {
      // Extract company name and optional field query
      const m = trimmed.match(/(customer|show customer|get customer)\s+(.+)/i);
      let companyName = m ? m[2].trim() : null;

      // Check if user is asking for a specific field of the company
      const fieldMatch = companyName.match(/(email|phone|balance|credit hold|status|currency|custom form|date created|last modified|entity id|company name|default address|subsidiary|overdue graph)/i);
      let fieldQuery = null;
      if (fieldMatch) {
        fieldQuery = fieldMatch[1].toLowerCase();
        // Remove the field query from companyName string
        companyName = companyName.replace(fieldMatch[0], '').trim();
      }

      if (companyName) {
        if (fieldQuery === 'overdue graph') {
          const { html, errors } = await generateOverdueGraphBase64();
          reply = html + (errors.length ? '\n' + errors.join('') : '');
        } else {
          const data = await searchCustomerByName(companyName);
          if (data) {
            const defaultAddress = typeof data.defaultAddress === 'string'
              ? data.defaultAddress
              : (data.defaultAddress
                  ? `${data.defaultAddress.address1 || ''}\n${data.defaultAddress.city || ''} ${data.defaultAddress.state || ''} ${data.defaultAddress.zip || ''}\n${data.defaultAddress.country || ''}`.trim()
                  : '-');

            if (fieldQuery) {
              // Map field queries to data fields
              const fieldMap = {
                'email': data.email,
                'phone': data.phone,
                'balance': data.balance,
                'days overdue': data.consolDaysOverdue,
                'credit hold': data.creditHoldOverride?.refName,
                'status': data.status,
                'currency': data.currency?.refName,
                'custom form': data.customForm?.refName,
                'date created': data.dateCreated ? new Date(data.dateCreated).toLocaleDateString() : '-',
                'last modified': data.lastModifiedDate ? new Date(data.lastModifiedDate).toLocaleDateString() : '-',
                'entity id': data.entityId,
                'company name': data.companyName,
                'default address': defaultAddress,
                'subsidiary': data.subsidiary?.refName,
              };
              const fieldValue = fieldMap[fieldQuery] ?? '-';
              reply = `The ${fieldQuery} of company ${companyName} is: ${fieldValue}.`;
            } else {
              reply =
                `📦 Customer: ${safe(data.companyName)}\n\n` +
                `📋 Details:\n` +
                ` 🆔 Customer ID: ${safe(data.id ?? data.internalId)}\n` +
                ` 🏷️ Entity ID: ${safe(data.entityId)}\n` +
                ` 🏢 Company Name: ${safe(data.companyName)}\n` +
                ` 📧 Email: ${safe(data.email)}\n` +
                ` 📞 Phone: ${safe(data.phone)}\n` +
                ` 🏠 Default Address: ${defaultAddress}\n` +
                ` 🏢 Subsidiary: ${safe(data.subsidiary?.refName)}\n` +
                ` 📊 Status: ${safe(data.status)}\n` +
                ` 💰 Currency: ${safe(data.currency?.refName)}\n` +
                ` 📝 Custom Form: ${safe(data.customForm?.refName)}\n` +
                ` 🗓️ Date Created: ${data.dateCreated ? new Date(data.dateCreated).toLocaleDateString() : '-'}\n` +
                ` 🗓️ Last Modified Date: ${data.lastModifiedDate ? new Date(data.lastModifiedDate).toLocaleDateString() : '-'}\n` +
                ` 💰 Balance: ${safe(data.balance)}\n` +
                ` 📊 Credit Hold: ${safe(data.creditHoldOverride?.refName)}\n`;
            }
          } else {
            reply = 'No customer found with that company name.';
          }
        }
      } else {
        reply = "Please provide a company name.";
      }

    // ----- Customer LIST fallback (any message with 'customer'/'customers' that's not ID or name) -----
    } else if (wantsListAll) {
      try {
        const allData = await getAllCustomers(); // get list -> IDs
        const ids = (allData?.items || []).map(i => i.id);

        if (!ids.length) {
          reply = 'No customers found.';
        } else {
const customers = [];
  const customerFetchErrors = [];

          const batchSize = 10; // Process in batches of 10 to avoid rate limiting
          for (let i = 0; i < ids.length; i += batchSize) {
            const batch = ids.slice(i, i + batchSize);
            const promises = batch.map(id => getCustomerData(id));
            const results = await Promise.allSettled(promises);
            const errors = []; // Declare errors in scope
            results.forEach((result, index) => {
              if (result.status === 'fulfilled') {
                customers.push(result.value);
              } else {
                errors.push(`Failed to fetch customer ${batch[index]}`);
              }
            });
            // Add a small delay between batches to respect rate limits
            if (i + batchSize < ids.length) {
              await new Promise(resolve => setTimeout(resolve, 1000)); // 1 second delay
            }
          }

          const total = customers.length;
          if (customers.length > 0) {
            const rows = customers.map(customerToRowObj);
            const tableHtml = customersToHtmlTable(rows);
            const xlsxData = rows;
            const ws = XLSX.utils.json_to_sheet(xlsxData);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Customers');
            const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
            const base64 = buffer.toString('base64');
            reply = `📋 All Customers (Total: ${total}):\n\n${tableHtml}\n\n<button onclick="const a = document.createElement('a'); a.href='data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64}'; a.download='customers.xlsx'; a.click();" style="background-color: #004d40; color: white;">Download XLSX</button>`;
          } else {
            reply = 'No customers found.';
          }
          reply += (errors.length ? '\n' + errors.join('') : '');
        }
      } catch (err) {
        console.error('Error fetching all customers:', err);
        reply = 'Failed to fetch all customers.';
      }

    // ----- Top N Sales Orders -----
    } else if (/show me top (\d+) sales orders?|top (\d+) sales orders?/i.test(trimmed)) {
      const match = trimmed.match(/show me top (\d+) sales orders?|top (\d+) sales orders?/i);
      const topN = match ? parseInt(match[1] || match[2]) : null;
      if (topN) {
        try {
          const data = await getAllSalesOrders(topN);
          const items = data.items || [];
          if (items.length > 0) {
            const rows = items.map(salesOrderToRowObj);
            const tableHtml = salesOrdersToHtmlTable(rows);
            const xlsxData = rows;
            const ws = XLSX.utils.json_to_sheet(xlsxData);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Top Sales Orders');
            const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
            const base64 = buffer.toString('base64');
            reply = `📋 Top ${topN} Sales Orders (Total: ${items.length}):\n\n${tableHtml}\n\n<button onclick="const a = document.createElement('a'); a.href='data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64}'; a.download='top_sales_orders.xlsx'; a.click();" style="background-color: #004d40; color: white;">Download XLSX</button>`;
          } else {
            reply = 'No sales orders found.';
          }
        } catch (err) {
          console.error('Error fetching top sales orders:', err);
          reply = 'Failed to fetch top sales orders.';
        }
      } else {
        reply = 'Please specify a valid number for top sales orders.';
      }

    // ----- Sales Order with maximum or minimum total -----
    } else if (/(display\s+)?sales?\s+order with (maximum|highest|max|minimum|lowest|min) total/i.test(trimmed)) {
      try {
        const match = trimmed.match(/(maximum|highest|max|minimum|lowest|min)/i);
        const type = match ? match[1].toLowerCase() : 'max';
        const isMax = ['maximum', 'highest', 'max'].includes(type);
        const typeLabel = isMax ? 'Maximum' : 'Minimum';
        // Fetch all sales orders to find max/min total
        const data = await getAllSalesOrders();
        const items = data.items || [];
        if (items.length > 0) {
          // Find the max or min total
          const totals = items.map(item => parseFloat(item.total) || 0);
          const targetTotal = isMax ? Math.max(...totals) : Math.min(...totals);
          // Filter items with the target total
          const filteredItems = items.filter(item => parseFloat(item.total) === targetTotal);
          if (filteredItems.length > 0) {
            const rows = filteredItems.map(salesOrderToRowObj);
            const tableHtml = salesOrdersToHtmlTable(rows);
            const xlsxData = rows;
            const ws = XLSX.utils.json_to_sheet(xlsxData);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Sales Orders');
            const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
            const base64 = buffer.toString('base64');
            reply = `📋 Sales Orders with ${typeLabel} Total (${filteredItems.length} found):\n\n${tableHtml}\n\n<button onclick="const a = document.createElement('a'); a.href='data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64}'; a.download='sales_orders.xlsx'; a.click();" style="background-color: #004d40; color: white;">Download XLSX</button>`;
          } else {
            reply = 'No sales orders found.';
          }
        } else {
          reply = 'No sales orders found.';
        }
      } catch (err) {
        reply = `Failed to execute query: ${err.message}`;
      }

    // ----- Sales Orders list -----
    } else if (/display all the sales order|list all sales orders?|show all sales orders?|get all sales orders?|all sales orders?/i.test(trimmed)) {
      try {
        const data = await getAllSalesOrders();
        const items = data.items || [];
        if (items.length > 0) {
          const rows = items.map(salesOrderToRowObj);
          const tableHtml = salesOrdersToHtmlTable(rows);
          const xlsxData = rows;
          const ws = XLSX.utils.json_to_sheet(xlsxData);
          const wb = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(wb, ws, 'Sales Orders');
          const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
          const base64 = buffer.toString('base64');
          reply = `📋 All Sales Orders (Total: ${items.length}):\n\n${tableHtml}\n\n<button onclick="const a = document.createElement('a'); a.href='data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64}'; a.download='sales_orders.xlsx'; a.click();" style="background-color: #004d40; color: white;">Download XLSX</button>`;
        } else {
          reply = 'No sales orders found.';
        }
      } catch (err) {
        console.error('Error fetching sales orders:', err);
        reply = 'Failed to fetch sales orders.';
      }

    // ----- Sales Order by ID -----
    } else if (/(?:display\s+the\s+|fetch\s+|show\s+|get\s+|can you fetch\s+)?sales?\s+order(?:\s+of)?\s+(\d+)/i.test(trimmed)) {
      const match = trimmed.match(/(?:display\s+the\s+|fetch\s+|show\s+|get\s+|can you fetch\s+)?sales?\s+order(?:\s+of)?\s+(\d+)/i);
      const salesOrderId = match ? match[1] || match[2] || match[3] : null;
      if (salesOrderId) {
        try {
          const data = await getSalesOrderById(salesOrderId);
          if (data) {
            const row = salesOrderToRowObj(data);
            const tableHtml = salesOrdersToHtmlTable([row]);
            reply = `📦 Sales Order\n\n${tableHtml}`;
          } else {
            reply = 'No sales order found with that ID.';
          }
        } catch (err) {
          console.error('Error fetching sales order:', err);
          reply = `Failed to fetch sales order. Error: ${err.message}`;
        }
      } else {
        reply = 'No sales order ID found.';
      }

    // ----- Work Orders list -----
    } else if (/display all the work order|list all work orders?|show all work orders?|get all work orders?|all work orders?/i.test(trimmed)) {
      try {
        const data = await getAllWorkOrders();
        const items = data.items || [];
        if (items.length > 0) {
          const rows = items.map(workOrderToRowObj);
          const tableHtml = workOrdersToHtmlTable(rows);
          const xlsxData = rows;
          const ws = XLSX.utils.json_to_sheet(xlsxData);
          const wb = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(wb, ws, 'Work Orders');
          const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
          const base64 = buffer.toString('base64');
          reply = `📋 All Work Orders (Total: ${items.length}):\n\n${tableHtml}\n\n<button onclick="const a = document.createElement('a'); a.href='data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64}'; a.download='work_orders.xlsx'; a.click();" style="background-color: #004d40; color: white;">Download XLSX</button>`;
        } else {
          reply = 'No work orders found.';
        }
      } catch (err) {
        console.error('Error fetching work orders:', err);
        reply = 'Failed to fetch work orders.';
      }

    // ----- Work Order by ID -----
    } else if (/(?:display\s+the\s+)?work\s+order(?:\s+of)?\s+(\d+)|show\s+(?:me\s+the\s+details\s+of\s+)?work\s+order\s+(\d+)|get\s+work\s+order\s+(\d+)/i.test(trimmed)) {
      const match = trimmed.match(/(?:display\s+the\s+)?work\s+order(?:\s+of)?\s+(\d+)|show\s+(?:me\s+the\s+details\s+of\s+)?work\s+order\s+(\d+)|get\s+work\s+order\s+(\d+)/i);
      const workOrderId = match ? match[1] || match[2] || match[3] : null;
      if (workOrderId) {
        try {
          const data = await getWorkOrderById(workOrderId);
          if (data) {
            const row = workOrderToRowObj(data);
            const tableHtml = workOrdersToHtmlTable([row]);
            reply = `📦 Work Order\n\n${tableHtml}`;
          } else {
            reply = 'No work order found with that ID.';
          }
        } catch (err) {
          console.error('Error fetching work order:', err);
          reply = 'Failed to fetch work order.';
        }
      } else {
        reply = 'No work order ID found.';
      }

    // ----- Specific item queries -----
    } else if (/give me the item name of item id (\d+)/i.test(trimmed)) {
      const match = trimmed.match(/give me the item name of item id (\d+)/i);
      const itemId = match ? match[1] : null;
      if (itemId) {
        try {
      const data = await fetchInventoryItemById(itemId);
      console.log('[API] Inventory item data:', JSON.stringify(data, null, 2));
      const itemName = data.displayName || data.itemId || itemId;
          reply = `🏷️ The name of item ${itemId} is ${itemName}.`;
        } catch (e) {
          reply = `❌ Item ${itemId} not found.`;
        }
      } else {
        reply = 'No item ID found.';
      }
    } else if (/fetch the base unit for item (\d+)/i.test(trimmed)) {
      const match = trimmed.match(/fetch the base unit for item (\d+)/i);
      const itemId = match ? match[1] : null;
      if (itemId) {
        try {
          const data = await fetchInventoryItemById(itemId);
          const baseUnit = data.baseUnit;
          const itemName = data.displayName || data.itemId || itemId;
          reply = baseUnit ? `🔹 The base unit of item ${itemName} is ${baseUnit}.` : `🔹 No base unit found for item ${itemName}.`;
        } catch (e) {
          reply = `❌ Item ${itemId} not found.`;
        }
      } else {
        reply = 'No item ID found.';
      }

    // ----- Item by numeric id (fallback) -----
    } else {
      const idMatch = message.match(/(\d+)/);
      const itemId = idMatch ? idMatch[1] : null;
      if (itemId) {
        try {
          const data = await fetchInventoryItemById(itemId);
          const itemName = data.displayName || data.itemId || itemId;

          // targeted field responses for items
          const checks = [
            { re: /purchase\s*description|purchasedescription/i, text: data.purchaseDescription ? `📝 The purchase description of item ${itemName} is: ${data.purchaseDescription}.` : "-" },
            { re: /cost\s*type|costtype/i, text: data.costEstimateType?.refName ? `💡 The cost type of item ${itemName} is: ${data.costEstimateType.refName}.` : "-" },
            { re: /costing\s*method|costingmethod/i, text: data.costingMethod?.refName ? `🧮 The costing method of item ${itemName} is: ${data.costingMethod.refName}.` : "-" },
            { re: /display\s*name|displayname/i, text: data.displayName ? `🏷️ The display name of item ${itemId} is ${data.displayName}.` : "-" },
            { re: /asset\s*account|assetaccount/i, text: data.assetAccount?.refName ? `🏦 The asset account of item ${itemName} is: ${data.assetAccount.refName}.` : "-" },
            { re: /income\s*account|incomeaccount/i, text: data.incomeAccount?.refName ? `💰 The income account of item ${itemName} is: ${data.incomeAccount.refName}.` : "-" },
            { re: /units\s*type|unitstype/i, text: data.unitsType?.refName ? `📏 The units type of item ${itemName} is: ${data.unitsType.refName}.` : "-" },
            { re: /stock(?:\s*unit)?|stockunit|quantity(?:\s*unit)?|quantityunit/i, text: data.stockUnit ? `📦 The stock unit of item ${itemName} is: ${data.stockUnit}.` : "-" },
            { re: /sale(?:\s*unit)?|saleunit/i, text: data.saleUnit ? `🛒 The sale unit of item ${itemName} is: ${data.saleUnit}.` : "-" },
            { re: /purchase(?:\s*unit)?|purchaseunit/i, text: data.purchaseUnit ? `🏷️ The purchase unit of item ${itemName} is: ${data.purchaseUnit}.` : "-" },
            { re: /consumption(?:\s*unit)?|consumptionunit/i, text: data.consumptionUnit ? `🔄 The consumption unit of item ${itemName} is: ${data.consumptionUnit}.` : "-" },
            { re: /base(?:\s*unit)?|baseunit/i, text: data.baseUnit ? `🔹 The base unit of item ${itemName} is ${data.baseUnit}.` : "-" },
            { re: /cost|price/i,
              text: (data.cost !== undefined)
                ? `💲 The cost of item ${itemName} is $${parseCost(data.cost).toFixed(2)}.`
                : (data.costEstimateType?.refName ? `💲 The cost of item ${itemName} is ${data.costEstimateType.refName}.` : "-")
            },
            { re: /name/i, text: `🏷️ The name of item ${itemId} is ${itemName}.` },
            { re: /locations/i, text: (() => {
                const locs = (data.locations?.links || [])
                  .map((l) => l.refName || l.id || (l.rel && l.rel !== 'self' ? l.rel : null))
                  .filter(Boolean);
                return locs.length ? `📍 The locations for item ${itemName} are: ${locs.join(', ')}.` : "-";
            })()
            },
            { re: /department/i, text: data.department?.refName ? `🏢 The department of item ${itemName} is ${data.department.refName}.` : "-" },
            { re: /subsidiary/i, text: data.subsidiary?.links ? `🏢 The subsidiary of item ${itemName} is: Yes.` : "-" },
            { re: /class/i, text: data.class?.refName ? `🏷️ The class of item ${itemName} is: ${data.class.refName}.` : "-" },
            { re: /created/i, text: data.createdDate ? `🗓️ The created date of item ${itemName} is: ${new Date(data.createdDate).toLocaleDateString()}.` : "-" },
          ];

          const targeted = checks.filter(c => c.re.test(message)).map(c => c.text);
          if (targeted.length) {
            reply = targeted.join('\n');
          } else {
            // full details
            const locs = (data.locations?.links || [])
              .map((l) => l.refName || l.id || (l.rel && l.rel !== 'self' ? l.rel : null))
              .filter(Boolean);
            const locationsLine = locs.length
              ? ' 📍 Locations:\n' + locs.map(l => ` - ${l}`).join('\n') + '\n'
              : ' 📍 Locations: No location found\n';

            reply =
              `📦 Item: ${safe(itemName)}\n\n` +
              `📋 Details:\n` +
              ` 🆔 Item ID: ${safe(data.id ?? data.internalId)}\n` +
              ` 🏷️ Item Name: ${safe(data.itemId)}\n` +
              ` 🏷️ Display Name: ${safe(data.displayName)}\n` +
              ` 🔹 Base Unit: ${safe(data.baseUnit)}\n` +
              ` 💲 Cost: ${data.cost !== undefined ? `$${parseCost(data.cost).toFixed(2)}` : 'No item or record found'}\n` +
              ` 💡 Cost Type: ${safe(data.costEstimateType?.refName)}\n` +
              ` 🧮 Costing Method: ${safe(data.costingMethod?.refName)}\n` +
              ` 🔄 Consumption Unit: ${safe(data.consumptionUnit)}\n` +
              ` 🏷️ Purchase Unit: ${safe(data.purchaseUnit)}\n` +
              ` 🛒 Sale Unit: ${safe(data.saleUnit)}\n` +
              ` 📦 Stock Unit: ${safe(data.stockUnit)}\n` +
              ` 📏 Units Type: ${safe(data.unitsType?.refName)}\n` +
              ` 🗓️ Created: ${data.createdDate ? new Date(data.createdDate).toLocaleDateString() : 'No item or record found'}\n` +
              ` 🏢 Department: ${safe(data.department?.refName)}\n` +
              ` 💰 Income Account: ${safe(data.incomeAccount?.refName)}\n` +
              ` 🏦 Asset Account: ${safe(data.assetAccount?.refName)}\n` +
              ` 🏷️ Class: ${safe(data.class?.refName)}\n` +
              ` 🏢 Subsidiary: ${data.subsidiary?.links ? 'Yes' : 'No item or record found'}\n` +
              ` 📝 Purchase Description: ${safe(data.purchaseDescription)}\n\n` +
              locationsLine;
          }
        } catch (e) {
          reply = "-";
        }
      }
    }

    // ---- END OF FALLBACK PATTERN MATCHING ----
    // Note: The pattern matching code above is kept as fallback only if Anthropic fails
    
    // Cache the reply, limit to 8 questions per user
    if (userQuestionCache.size >= 8) {
      const firstKey = userQuestionCache.keys().next().value;
      userQuestionCache.delete(firstKey);
    }
    userQuestionCache.set(trimmed, reply);

    // store assistant reply
    await pool.query(
      'INSERT INTO messages (user_id, content, role) VALUES ($1, $2, $3)',
      [userId, reply, 'assistant']
    );

    res.json({ reply });
  } catch (err) {
    console.error('Chat error:', err);
    res.status(500).json({ error: 'Chat processing failed' });
  }
});

module.exports = router;
