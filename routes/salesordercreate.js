const fetch = require('node-fetch');
const crypto = require('crypto');
const { getAuthHeader } = require('../netsuite');
const stringSimilarity = require('string-similarity');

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

async function createSalesOrder(customerId, itemsArray) {
  console.log(`[SALES ORDER API] createSalesOrder called - customerId: ${customerId}, items count: ${itemsArray.length}`);
  console.log('[SALES ORDER API] Items array:', itemsArray);
  try {
    const url = `https://${process.env.ACCOUNT_ID_URL.toLowerCase()}.suitetalk.api.netsuite.com/services/rest/record/v1/salesOrder/`;
    const headers = {
      ...getAuthHeader(url, 'POST'),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };

    const uniqueId = crypto.randomUUID();
    const body = {
      entity: String(customerId),
      memo: `Chatbot order created at ${new Date().toISOString()} - UUID: ${uniqueId}`,
      item: {
        items: itemsArray.map(item => ({
          item: {
            id: item.itemId
          },
          quantity: item.quantity,
          rate: item.rate
        }))
      }
    };  

    console.log('Creating sales order with data:', JSON.stringify(body, null, 2));

    const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    console.log('NetSuite API response status:', resp.status);
    console.log('NetSuite API response headers:', resp.headers);

    if (resp.ok || resp.status === 204) {
      if (resp.status === 204) {
        // For 204 No Content, extract order ID from location header
        const location = resp.headers.get('location');
        if (location) {
          const orderId = location.split('/').pop(); // Extract ID from URL
          const appLocation = `https://${process.env.ACCOUNT_ID_URL.toLowerCase()}.app.netsuite.com/app/accounting/transactions/salesord.nl?id=${orderId}`;
          console.log('Sales order created successfully with ID:', orderId);
          return { success: true, orderId, location: appLocation };
        } else {
          return { success: false, error: 'Sales order created but no location header provided.' };
        }
      } else {
        const data = await resp.json();
        console.log('Sales order created successfully:', data);
        return { success: true, orderId: data.id || 'N/A', data };
      }

    } else {

    let errorMessage = `HTTP ${resp.status}: ${resp.statusText}`;
      try {
        const errorData = await resp.json();
        console.log('NetSuite API error response:', errorData);
        errorMessage += ` - ${errorData.message || JSON.stringify(errorData)}`;
      } catch (parseError) {
        console.log('Failed to parse error response:', parseError);
        const errorText = await resp.text();
        console.log('Raw error response:', errorText);
        errorMessage += ` - ${errorText}`;
      }
      return { success: false, error: errorMessage };
    }
  } catch (err) {
    console.error('Error creating sales order:', err);
    return { success: false, error: 'Failed to create sales order.' };
  }
}

function parseSalesOrderMessage(message) {
  const trimmed = message.trim().replace(/\.$/, '');

  // Parse the message for customer name (e.g., "customer ABC Pvt Ltd")
  const customerMatch = trimmed.match(/customer\s+(.+?)(?:\s+with|\s+for|$)/i);
  const customerName = customerMatch ? customerMatch[1].trim() : null;

  // Parse multiple items, quantities, and rates
  const items = [];
  // Regex to match patterns like "2 laptops at 50,000 each" or "item laptop quantity 2 rate 50000" or "item laptop quantity 2"
  const itemRegex = /(\d+)\s+([a-zA-Z\s\d\.\-\(\)]+?)\s+at\s+(\d+(?:,\d{3})*(?:\.\d{2})?)\s+each|item\s+([a-zA-Z\s\d\.\-\(\)]+?)\s+quantity\s+(\d+)(?:\s+rate\s+(\d+(?:\.\d+)?))?/gi;
  let match;
  while ((match = itemRegex.exec(trimmed)) !== null) {
    if (match[1] && match[2] && match[3]) {
      // Pattern: quantity itemName at rate each
      const quantity = parseInt(match[1]);
      const itemName = match[2].trim();
      const rate = parseFloat(match[3].replace(/,/g, ''));
      items.push({ itemName, quantity, rate });
    } else if (match[4] && match[5]) {
      // Pattern: item itemName quantity X rate Y (or just item itemName quantity X)
      const itemName = match[4].trim();
      const quantity = parseInt(match[5]);
      const rate = match[6] ? parseFloat(match[6]) : null;
      items.push({ itemName, quantity, rate });
    }
  }

  return { customerName, items };
}

// Lookup customer ID by name using SuiteQL
async function lookupCustomerId(customerName) {
  console.log(`[SALES ORDER LOOKUP] Looking up customer: "${customerName}"`);
  try {
    const query = `SELECT id FROM customer WHERE companyname LIKE '%${customerName}%'`;
    const data = await querySuiteQLDirect(query);
    if (data.items && data.items.length > 0) {
      return data.items[0].id;
    }
    return null;
  } catch (err) {
    console.error('Error looking up customer:', err);
    return null;
  }
}

// Fetch all item names for fuzzy matching
async function fetchAllItemNames() {
  try {
    const query = `SELECT displayname, itemid FROM item`;
    const data = await querySuiteQLDirect(query);
    console.log('Fetched items data:', data);
    if (data.items && data.items.length > 0) {
      const itemNames = data.items.map(item => item.itemid || item.displayname);
      console.log('Mapped item names:', itemNames.slice(0, 10)); // Log first 10 items
      return itemNames;
    }
    console.log('No items found in response');
    return [];
  } catch (err) {
    console.error('Error fetching item names:', err);
    return [];
  }
}

// Exact match check
function findExactItem(userInput, itemsList) {
  return itemsList.find(
    item => item.toLowerCase() === userInput.toLowerCase()
  );
}

// Find similar items using fuzzy matching
function findSimilarItems(userInput, itemsList) {
  console.log('Finding similar items for:', userInput);
  console.log('Items list length:', itemsList.length);
  console.log('First 5 items:', itemsList.slice(0, 5));

  const matches = stringSimilarity.findBestMatch(userInput, itemsList);
  console.log('Best match:', matches.bestMatch);

  const filtered = matches.ratings
    .filter(r => r.rating >= 0.2)   // lowered threshold for better matching
    .map(r => r.target);

  console.log('Filtered suggestions:', filtered);
  return filtered;
}

// Validate item name
async function validateItemName(userInput) {
  const itemsList = await fetchAllItemNames();

  const exactItem = findExactItem(userInput, itemsList);

  if (exactItem) {
    return {
      status: "FOUND",
      item: exactItem
    };
  }

  const suggestions = findSimilarItems(userInput, itemsList);

  if (suggestions.length > 0) {
    return {
      status: "SUGGESTIONS",
      suggestions
    };
  }

  return {
    status: "NOT_FOUND"
  };
}

// Lookup item ID by exact name using SuiteQL
async function lookupItemId(itemName) {
  console.log(`[SALES ORDER LOOKUP] Looking up item ID for: "${itemName}"`);
  try {
    const query = `SELECT id FROM item WHERE displayname = '${itemName}' OR itemid = '${itemName}'`;
    const data = await querySuiteQLDirect(query);
    if (data.items && data.items.length > 0) {
      return data.items[0].id;
    }
    return null;
  } catch (err) {
    console.error('Error looking up item:', err);
    return null;
  }
}

// Suggest similar item names using fuzzy matching
async function suggestItemNames(itemName, limit = 5) {
  try {
    const itemsList = await fetchAllItemNames();
    const suggestions = findSimilarItems(itemName, itemsList);
    return suggestions.slice(0, limit);
  } catch (err) {
    console.error('Error suggesting item names:', err);
    return [];
  }
}

// Validate sales order data
function validateSalesOrderData(customerName, items) {
  const errors = [];
  if (!customerName) {
    errors.push('Customer name is required.');
  } else if (/^\d+$/.test(customerName)) {
    errors.push('Customer name cannot be digits only.');
  }
  if (!items || items.length === 0) {
    errors.push('At least one item is required.');
  } else {
    items.forEach((item, index) => {
      if (!item.itemName) {
        errors.push(`Item ${index + 1}: Item name is required.`);
      }
      if (!item.quantity || item.quantity <= 0) {
        errors.push(`Item ${index + 1}: Quantity must be a positive number.`);
      }
      if (item.rate !== null && item.rate < 0) {
        errors.push(`Item ${index + 1}: Rate cannot be negative.`);
      }
    });
  }
  return errors;
}

// Enrich and map data to NetSuite IDs
async function enrichSalesOrderData(customerName, items) {
  const customerId = await lookupCustomerId(customerName);
  if (!customerId) {
    throw new Error(`Customer "${customerName}" not found.`);
  }

  const enrichedItems = [];
  for (const item of items) {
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

  return { customerId, items: enrichedItems };
}

module.exports = {
  createSalesOrder,
  parseSalesOrderMessage,
  validateSalesOrderData,
  enrichSalesOrderData,
  lookupCustomerId,
  lookupItemId,
  suggestItemNames,
  validateItemName,
  fetchAllItemNames,
  findExactItem,
  findSimilarItems
};
