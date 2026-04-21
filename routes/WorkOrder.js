const express = require('express');
const fetch = require('node-fetch');
const { getAuthHeader } = require('../netsuite');
const XLSX = require('xlsx');

const router = express.Router();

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

router.get('/', async (req, res) => {
  try {
    const ids = req.query.ids;
    const limit = req.query.limit ? parseInt(req.query.limit, 10) : undefined;
    if (ids) {
      const idArray = ids.split(',').map(id => id.trim());
      const data = await getMultipleWorkOrders(idArray);
      res.json(data);
    } else {
      const query = "select trandate,tranid from transaction where type='WorkOrd'";
      const data = await querySuiteQLDirect(query);
      res.json(data);
    }
  } catch (error) {
    console.error('Error fetching work orders:', error);
    res.status(500).json({ error: 'Failed to fetch work orders' });
  }
});

// GET /workOrder/:id - Fetch a specific work order by ID using SuiteQL
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const data = await getWorkOrderById(id);
    if (data) {
      res.json(data);
    } else {
      res.status(404).json({ error: 'Work order not found' });
    }
  } catch (error) {
    console.error('Error fetching work order:', error);
    res.status(500).json({ error: 'Failed to fetch work order' });
  }
});

// POST /workOrder/transactions - Fetch work order transactions using SuiteQL
router.post('/transactions', async (req, res) => {
  try {
    const query = req.body.q || "select trandate,tranid from transaction where type='WorkOrd'";
    const data = await querySuiteQLDirect(query);
    res.json(data);
  } catch (error) {
    console.error('Error fetching work order transactions:', error);
    res.status(500).json({ error: 'Failed to fetch work order transactions' });
  }
});

// POST /workOrder - Create a new work order
router.post('/', async (req, res) => {
  try {
    const workOrderData = req.body;
    const data = await createWorkOrder(workOrderData);
    res.status(201).json(data);
  } catch (error) {
    console.error('Error creating work order:', error);
    res.status(500).json({ error: 'Failed to create work order' });
  }
});

function safe(val, fallback = '-') {
  return val !== undefined && val !== null && val !== '' ? val : fallback;
}

function workOrderToRowObj(wo) {
  return {
    id: safe(wo.id),
    tranId: safe(wo.tranId),
    assembly: safe(Array.isArray(wo.assemblyItem) ? wo.assemblyItem.map(i => i.refName).join(', ') : wo.assemblyItem?.refName),
    billOfMaterials: safe(Array.isArray(wo.billOfMaterials) ? wo.billOfMaterials.map(i => i.refName).join(', ') : wo.billOfMaterials?.refName),
    quantity: safe(wo.quantity),
    status: safe(wo.status?.refName),
  };
}

function workOrdersToHtmlTable(rows) {
  const columns = [
    { key: 'id', label: 'Work Order ID' },
    { key: 'tranId', label: 'Transaction ID' },
    { key: 'assembly', label: 'Assembly' },
    { key: 'billOfMaterials', label: 'Bill of Materials' },
    { key: 'quantity', label: 'Quantity' },
    { key: 'status', label: 'Status' }
  ];
  return dataToHtmlTable(rows, { columns, title: 'Work Orders', numericCols: ['quantity'] });
}

async function getMultipleWorkOrders(ids) {
  const workOrders = [];
  for (const id of ids) {
    try {
      const workOrder = await getWorkOrderById(id);
      if (workOrder) {
        workOrders.push(workOrder);
      }
    } catch (error) {
      console.error(`Error fetching work order ${id}:`, error);
    }
  }
  return workOrders;
}

async function getAllWorkOrders(limit = null) {
  try {
    console.log('Starting getAllWorkOrders with limit:', limit);
    const url = `https://${process.env.ACCOUNT_ID_URL.toLowerCase()}.suitetalk.api.netsuite.com/services/rest/record/v1/workorder${limit ? `?limit=${limit}` : ''}`;
    console.log('Fetching URL:', url);
    const headers = {
      ...getAuthHeader(url, 'GET'),
      Accept: 'application/json',
    };
    const resp = await fetch(url, { headers });
    console.log('Response status:', resp.status);
    if (!resp.ok) {
      throw new Error(`NetSuite API error: ${resp.status} ${resp.statusText}`);
    }
    const data = await resp.json();
    console.log('[API] Work orders list response:', JSON.stringify(data, null, 2));
    console.log('Full API response:', JSON.stringify(data, null, 2));
    console.log('Data received, items count:', data.items ? data.items.length : 0);
    let ids = data.items.map(item => item.id);
    // If limit is specified, slice to only fetch that many full records
    if (limit && ids.length > limit) {
      ids = ids.slice(0, limit);
    }
    console.log('IDs to fetch:', ids.length);
    const fullItems = [];
    const batchSize = 10; // Process in batches of 10 to avoid rate limiting
    for (let i = 0; i < ids.length; i += batchSize) {
      const batch = ids.slice(i, i + batchSize);
      console.log(`Processing batch ${Math.floor(i / batchSize) + 1} with ${batch.length} items`);
      const promises = batch.map(id => getWorkOrderById(id));
      const results = await Promise.allSettled(promises);
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          fullItems.push(result.value);
        } else {
          console.error(`Error fetching work order ${batch[index]}:`, result.reason);
        }
      });
      // Add a small delay between batches to respect rate limits
      if (i + batchSize < ids.length) {
        await new Promise(resolve => setTimeout(resolve, 1000)); // 1 second delay
      }
    }
    console.log('Full items fetched:', fullItems.length);
    return { items: fullItems };
  } catch (error) {
    console.error('Error in getAllWorkOrders:', error);
    throw error;
  }
}

async function getWorkOrderById(id) {
  const url = `https://${process.env.ACCOUNT_ID_URL.toLowerCase()}.suitetalk.api.netsuite.com/services/rest/record/v1/workorder/${id}`;
  const headers = {
    ...getAuthHeader(url, 'GET'),
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  try {
    const resp = await fetch(url, { method: 'GET', headers });
    if (!resp.ok) {
      if (resp.status === 404) {
        return null;
      }
      throw new Error(`Error fetching work order: ${resp.statusText}`);
    }
    const data = await resp.json();
    console.log('[API] Work order by ID response:', JSON.stringify(data, null, 2));
    return data;
  } catch (error) {
    console.error('Error fetching work order by ID:', error);
    throw error;
  }
}

async function createWorkOrder(workOrderData) {
  const url = `https://${process.env.ACCOUNT_ID_URL.toLowerCase()}.suitetalk.api.netsuite.com/services/rest/record/v1/workorder`;
  const headers = {
    ...getAuthHeader(url, 'POST'),
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  try {
    const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(workOrderData) });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(`Error creating work order: ${JSON.stringify(data)}`);
    }
    return data;
  } catch (error) {
    console.error('Error creating work order:', error);
    throw error;
  }
}

module.exports = {
  router,
  workOrderToRowObj,
  workOrdersToHtmlTable,
  getWorkOrderById,
  getMultipleWorkOrders,
  getAllWorkOrders,
  createWorkOrder,
};
