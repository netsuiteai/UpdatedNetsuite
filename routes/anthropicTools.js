const { getCustomerData, getAllCustomers, searchCustomerByName } = require('./customerRoutes');
const { fetchInventoryItemById, searchInventoryItems } = require('./inventoryRoutes');
const { getAllSalesOrders, getSalesOrderById } = require('./Sales');
const { getAllWorkOrders, getWorkOrderById } = require('./WorkOrder');
const { createSalesOrder, lookupCustomerId, lookupItemId } = require('./salesordercreate');

// Helper function to safely parse cost
function parseCost(cost) {
  if (cost === undefined || cost === null) return 0;
  if (typeof cost === 'number') return cost;
  const parsed = parseFloat(String(cost).replace(/[^0-9.-]/g, ''));
  return Number.isNaN(parsed) ? 0 : parsed;
}

// Tool definitions for Anthropic Claude
const netsuiteTools = [
  {
    name: "get_customer",
    description: "Get detailed information about a specific customer by their ID.",
    input_schema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "The NetSuite customer ID (numeric)" },
        field: {
          type: "string",
          description: "Optional specific field to retrieve (email, phone, balance, company name, etc.)",
        },
      },
      required: ["customer_id"],
    },
  },
  {
    name: "search_customer_by_name",
    description: "Search for a customer by company name.",
    input_schema: {
      type: "object",
      properties: {
        company_name: { type: "string", description: "The company name to search for" },
        field: {
          type: "string",
          description: "Optional specific field to retrieve (email, phone, balance, etc.)",
        },
      },
      required: ["company_name"],
    },
  },
  {
    name: "list_all_customers",
    description: "Get a list of all customers.",
    input_schema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Optional limit on number of customers to return" },
      },
    },
  },
  {
    name: "get_inventory_item",
    description: "Get detailed information about a specific inventory item by its ID.",
    input_schema: {
      type: "object",
      properties: {
        item_id: { type: "string", description: "The NetSuite item ID (numeric)" },
        field: {
          type: "string",
          description: "Optional specific field to retrieve (cost, name, location, etc.)",
        },
      },
      required: ["item_id"],
    },
  },
  {
    name: "get_item_name",
    description: "Get the name of an item given its ID.",
    input_schema: {
      type: "object",
      properties: {
        item_id: { type: "string", description: "The NetSuite item ID (numeric)" },
      },
      required: ["item_id"],
    },
  },
  {
    name: "get_base_unit",
    description: "Get the base unit of an item given its ID.",
    input_schema: {
      type: "object",
      properties: {
        item_id: { type: "string", description: "The NetSuite item ID (numeric)" },
      },
      required: ["item_id"],
    },
  },
  {
    name: "list_all_inventory_items",
    description: "Get a list of all inventory items (optionally filtered by search term).",
    input_schema: {
      type: "object",
      properties: {
        search: { type: "string", description: "Search term for item name/ID" },
        limit: { type: "number", description: "Optional limit" },
      },
    },
  },
  {
    name: "search_inventory_by_name",
    description: "Search inventory by name.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
      },
      required: ["query"],
    },
  },
  {
    name: "create_sales_order",
    description: "Create a new sales order in NetSuite.",
    input_schema: {
      type: "object",
      properties: {
        customer_name: { type: "string", description: "Customer name or company name" },
        customer_id: { type: "string", description: "Optional customer ID if already known" },
        items: {
          type: "array",
          description: "Array of items to add to the sales order",
          items: {
            type: "object",
            properties: {
              item_name: { type: "string", description: "The item name/display name" },
              item_id: { type: "string", description: "Optional item ID if already known" },
              quantity: { type: "number", description: "Quantity of the item" },
              rate: { type: "number", description: "Optional rate/price per unit" },
            },
            required: ["item_name", "quantity"],
          },
        },
      },
      required: ["customer_name", "items"],
    },
  },
  {
    name: "get_sales_order",
    description: "Get details of a specific sales order by its ID.",
    input_schema: {
      type: "object",
      properties: {
        sales_order_id: { type: "string", description: "The NetSuite sales order ID (numeric)" },
      },
      required: ["sales_order_id"],
    },
  },
  {
    name: "list_sales_orders",
    description: "Get a list of sales orders.",
    input_schema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Optional limit on number of orders to return" },
      },
    },
  },
  {
    name: "list_work_orders",
    description: "Get a list of work orders.",
    input_schema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Optional limit on number of orders to return" },
      },
    },
  },
];

// Function to execute NetSuite API calls based on tool name
async function callYourNetSuiteAPI(toolName, toolInput) {
  console.log(`[TOOL] Executing ${toolName}:`, JSON.stringify(toolInput, null, 2));

  switch (toolName) {
    case "get_customer": {
      const { customer_id, field } = toolInput;
      const data = await getCustomerData(customer_id);
      if (field) {
        const fieldMap = {
          email: data.email,
          phone: data.phone,
          balance: data.balance,
          "company name": data.companyName,
          companyname: data.companyName,
          "entity id": data.entityId,
          entityid: data.entityId,
          status: data.status,
          currency: data.currency?.refName,
          subsidiary: data.subsidiary?.refName,
          "default address": data.defaultAddress,
          "credit hold": data.creditHoldOverride?.refName,
        };
        return { [field]: fieldMap[field?.toLowerCase()] ?? 'Field not found' };
      }
      return data;
    }

    case "search_customer_by_name": {
      const { company_name, field } = toolInput;
      const data = await searchCustomerByName(company_name);
      if (!data) return { error: `No customer found with company name: ${company_name}` };

      if (field) {
        const fieldMap = {
          email: data.email,
          phone: data.phone,
          balance: data.balance,
          "company name": data.companyName,
          companyname: data.companyName,
        };
        return { [field]: fieldMap[field?.toLowerCase()] ?? 'Field not found' };
      }

      return data;
    }

    case "list_all_customers": {
      const { limit } = toolInput;
      const allData = await getAllCustomers();
      const ids = (allData?.items || []).map((i) => i.id);
      const max = typeof limit === 'number' ? Math.min(limit, ids.length) : ids.length;
      if (!max) return { customers: [], message: 'No customers found' };

      const customers = [];
      const batchSize = 50;
      for (let i = 0; i < max; i += batchSize) {
        const batch = ids.slice(i, i + batchSize);
        const results = await Promise.all(batch.map((id) => getCustomerData(id).catch(() => null)));
        customers.push(...results.filter(Boolean));
        await new Promise((r) => setTimeout(r, 200));
      }

      return {
        customers: customers.map((c) => ({
          id: c.id,
          companyName: c.companyName,
          email: c.email,
          phone: c.phone,
          balance: c.balance,
        })),
        total: ids.length,
      };
    }

    case "get_inventory_item": {
      const { item_id, field } = toolInput;
      const data = await fetchInventoryItemById(item_id);

      if (field) {
        const fieldMap = {
          cost: data.cost,
          name: data.displayName || data.itemId,
          "item name": data.displayName || data.itemId,
          location: data.locations?.links?.map((l) => l.refName || l.id) || [],
          "base unit": data.baseUnit,
          "units type": data.unitsType?.refName,
        };
        return { [field]: fieldMap[field?.toLowerCase()] ?? 'Field not found' };
      }

      return {
        id: data.id,
        itemId: data.itemId,
        displayName: data.displayName,
        cost: parseCost(data.cost),
        baseUnit: data.baseUnit,
        unitsType: data.unitsType?.refName,
      };
    }

    case "get_item_name": {
      const { item_id } = toolInput;
      const data = await fetchInventoryItemById(item_id);
      return {
        item_id,
        item_name: data.displayName || data.itemId,
        message: `The name of item ${item_id} is ${data.displayName || data.itemId}`,
      };
    }

    case "get_base_unit": {
      const { item_id } = toolInput;
      const data = await fetchInventoryItemById(item_id);
      return {
        item_id,
        base_unit: data.baseUnit,
        message: `The base unit of item ${item_id} is ${data.baseUnit || 'not specified'}`,
      };
    }

    case "list_all_inventory_items": {
      const { search } = toolInput;
      const itemsData = search ? await searchInventoryItems(search) : [];
      const items = itemsData.map((item) => ({
        id: item.id,
        itemId: item.itemId,
        displayName: item.displayName,
        cost: parseCost(item.cost),
        baseUnit: item.baseUnit,
      }));
      return { items, total: items.length };
    }

    case "search_inventory_by_name": {
      const { query } = toolInput;
      const itemsData = await searchInventoryItems(query);
      const items = itemsData.map((item) => ({
        id: item.id,
        itemId: item.itemId,
        displayName: item.displayName,
        cost: parseCost(item.cost),
        baseUnit: item.baseUnit,
      }));
      return { items, total: items.length, query };
    }

    case "create_sales_order": {
      const { customer_name, customer_id, items } = toolInput;

      let custId = customer_id;
      if (!custId && customer_name) {
        custId = await lookupCustomerId(customer_name);
        if (!custId) return { success: false, error: `Customer "${customer_name}" not found` };
      }
      if (!custId) return { success: false, error: 'Customer ID or name is required' };

      const enrichedItems = [];
      for (const item of items) {
        let itemId = item.item_id;
        if (!itemId && item.item_name) itemId = await lookupItemId(item.item_name);
        if (!itemId) return { success: false, error: `Item "${item.item_name}" not found` };

        enrichedItems.push({
          itemId,
          quantity: item.quantity,
          rate: item.rate || 0,
        });
      }

      return createSalesOrder(custId, enrichedItems);
    }

    case "get_sales_order": {
      const { sales_order_id } = toolInput;
      const data = await getSalesOrderById(sales_order_id);
      if (!data) return { error: `Sales order ${sales_order_id} not found` };
      return data;
    }

    case "list_sales_orders": {
      const { limit } = toolInput;
      const data = await getAllSalesOrders(limit);
      return { salesOrders: data.items || [], total: data.items?.length || 0 };
    }

    case "list_work_orders": {
      const { limit } = toolInput;
      const data = await getAllWorkOrders();
      return { workOrders: (data.items || []).slice(0, limit || 10000), total: data.items?.length || 0 };
    }

    default:
      return { error: `Unknown tool: ${toolName}` };
  }
}

module.exports = {
  netsuiteTools,
  callYourNetSuiteAPI,
};

