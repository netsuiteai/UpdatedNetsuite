const express = require('express');
const fetch = require('node-fetch');
const { getAuthHeader } = require('../netsuite');
const XLSX = require('xlsx');

const router = express.Router();

// GET /sales - Fetch sales orders with optional limit using NetSuite REST API
router.get('/', async (req, res) => {
  try {
    const limit = req.query.limit ? parseInt(req.query.limit, 10) : undefined;
    const url = `https://${process.env.ACCOUNT_ID_URL.toLowerCase()}.suitetalk.api.netsuite.com/services/rest/record/v1/salesorder${limit ? `?limit=${limit}` : ''}`;
    const headers = {
      ...getAuthHeader(url, 'GET'),
      Accept: 'application/json',
    };
    const resp = await fetch(url, { headers });
    if (!resp.ok) {
      throw new Error(`NetSuite API error: ${resp.status} ${resp.statusText}`);
    }
    const data = await resp.json();
    console.log('[API] Sales orders list response:', JSON.stringify(data, null, 2));
    res.json({ items: data.items || [] });
  } catch (error) {
    console.error('Error fetching sales orders:');
    res.status(500).json({ error: 'Failed to fetch sales orders' });
  }
});

// GET /sales/:id - Fetch a specific sales order by ID using NetSuite REST API
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const url = `https://${process.env.ACCOUNT_ID_URL.toLowerCase()}.suitetalk.api.netsuite.com/services/rest/record/v1/salesOrder/${id}`;
    const headers = {
      ...getAuthHeader(url, 'GET'),
      Accept: 'application/json',
    };
      const resp = await fetch(url, { headers });
      if (!resp.ok) {
        throw new Error(`NetSuite API error: ${resp.status} ${resp.statusText}`);
      }
      const data = await resp.json();
      console.log('[API] Single sales order response:', JSON.stringify(data, null, 2));
      res.json(data);
  } catch (error) {
    console.error('Error fetching sales order:', error);
    res.status(500).json({ error: 'Failed to fetch sales order' });
  }
});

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

async function getAllSalesOrders(limit = null) {
  try {
    console.log('Starting getAllSalesOrders with limit:', limit);
    const url = `https://${process.env.ACCOUNT_ID_URL.toLowerCase()}.suitetalk.api.netsuite.com/services/rest/record/v1/salesorder${limit ? `?limit=${limit}` : ''}`;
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
    console.log('Full API response:', JSON.stringify(data, null, 2));
    console.log('Data received, items count:', data.items ? data.items.length : 0);
    let ids = data.items.map(item => item.id);
    // If limit is specified, slice to only fetch that many full records
    if (limit && ids.length > limit) {
      ids = ids.slice(0, limit);
    }
    console.log('IDs to fetch:', ids.length);
    const fullItems = [];
    const batchSize = 100; // Process in batches of 100 to avoid rate limiting
    for (let i = 0; i < ids.length; i += batchSize) {
      const batch = ids.slice(i, i + batchSize);
      console.log(`Processing batch ${Math.floor(i / batchSize) + 1} with ${batch.length} items`);
      const promises = batch.map(id => getSalesOrderById(id));
      const results = await Promise.allSettled(promises);
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          fullItems.push(result.value);
        } else {
          console.error(``);
        }
      });
      // Add a small delay between batches to respect rate limits
      if (i + batchSize < ids.length) {
        await new Promise(resolve => setTimeout(resolve, 2000)); // 2 second delay
      }
    }
    console.log('Full items fetched:', fullItems.length);
    return { items: fullItems };
  } catch (error) {
    console.error('Error in getAllSalesOrders:', error);
    throw error;
  }
}

function safe(val, fallback = '-') {
  return val !== undefined && val !== null && val !== '' ? val : fallback;
}

function salesOrderToRowObj(so) {
  return {
    id: safe(so.id),
    tranId: safe(so.tranId),
    entity: safe(so.entity?.refName),
    total: safe(so.total),
    status: safe(so.status?.refName),
    trandate: so.trandate ? new Date(so.trandate).toLocaleDateString() : '-',
  };
}

function salesOrdersToHtmlTable(rows) {
  const columns = [
    { key: 'id', label: 'Sales Order ID' },
    { key: 'tranId', label: 'Transaction ID' },
    { key: 'entity', label: 'Entity' },
    { key: 'total', label: 'Total' },
    { key: 'status', label: 'Status' },
    { key: 'trandate', label: 'Transaction Date' }
  ];
  return dataToHtmlTable(rows, { columns, title: 'Sales Orders', numericCols: ['total'] });
}

async function getSalesOrderById(id) {
  const maxRetries = 5;
  let delay = 1000; // 1 second initial delay
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const url = `https://${process.env.ACCOUNT_ID_URL.toLowerCase()}.suitetalk.api.netsuite.com/services/rest/record/v1/salesOrder/${id}`;
      const headers = {
        ...getAuthHeader(url, 'GET'),
        Accept: 'application/json',
      };
      const resp = await fetch(url, { headers });
      if (resp.ok) {
        const data = await resp.json();
        return data;
      } else if (resp.status === 429 && attempt < maxRetries) {
        console.log(`Rate limited, retrying in ${delay}ms... (attempt ${attempt + 1}/${maxRetries + 1})`);
        await new Promise(resolve => setTimeout(resolve, delay));
        delay *= 2; // Exponential backoff
      } else {
        throw new Error(`NetSuite API error: ${resp.status} ${resp.statusText}`);
      }
    } catch (error) {
      if (attempt === maxRetries) {
        console.error('Error fetching sales order after retries:', error);
        throw error;
      } else {
        console.log(``);
        await new Promise(resolve => setTimeout(resolve, delay));
        delay *= 2;
      }
    }
  }
}



module.exports = {
  router,
  getAllSalesOrders,
  salesOrderToRowObj,
  salesOrdersToHtmlTable,
  getSalesOrderById,
};
