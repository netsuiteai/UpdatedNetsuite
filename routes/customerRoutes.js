
// routes/customerRoutes.js
const express = require('express');
const fetch = require('node-fetch');
const { ChartJSNodeCanvas } = require('chartjs-node-canvas');
const { getAuthHeader } = require('../netsuite');
const { requireAuth } = require('../auth');
const XLSX = require('xlsx');

const router = express.Router();

// ---------- Internal helpers (exported at bottom) ----------
async function getCustomerData(customerId) {
  const url = `https://${process.env.ACCOUNT_ID_URL.toLowerCase()}.suitetalk.api.netsuite.com/services/rest/record/v1/customer/${customerId}`;
  const headers = {
    ...getAuthHeader(url, 'GET'),
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const resp = await fetch(url, { method: 'GET', headers });
  const data = await resp.json();
  console.log('[API] Customer data response:', JSON.stringify(data, null, 2));
  if (!resp.ok) throw new Error(`Error fetching customer ${customerId}: ${JSON.stringify(data)}`);
  return data;
}

async function getAllCustomers() {
  const maxRetries = 3;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const url = `https://${process.env.ACCOUNT_ID_URL.toLowerCase()}.suitetalk.api.netsuite.com/services/rest/record/v1/customer/`;
      const headers = {
        ...getAuthHeader(url, 'GET'),
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      const resp = await fetch(url, { method: 'GET', headers });
      const data = await resp.json();
      console.log('[API] All customers list response:', JSON.stringify(data, null, 2));
      if (!resp.ok) throw new Error(`Error fetching all customers: ${JSON.stringify(data)}`);
      return data;
    } catch (error) {
      if (attempt === maxRetries) throw error;
      // Wait before retrying (exponential backoff)
      await new Promise(resolve => setTimeout(resolve, Math.pow(2, attempt) * 1000));
    }
  }
}

async function searchCustomerByName(name) {
  const query = `SELECT id FROM customer WHERE LOWER(companyName) = LOWER('${name.replace(/'/g, "''")}')`;
  const result = await querySuiteQL(query);
  if (!result.items || !result.items.length) return null;
  const customerId = result.items[0].id;
  const data = await getCustomerData(customerId);
  return data;
}

async function querySuiteQL(query) {
  const url = `https://${process.env.ACCOUNT_ID_URL.toLowerCase()}.suitetalk.api.netsuite.com/services/rest/query/v1/suiteql`;
  const headers = {
    ...getAuthHeader(url, 'POST'),
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Prefer: 'transient',
  };
  const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ q: query }) });
  const data = await resp.json();
  if (!resp.ok) throw new Error(`SuiteQL error: ${JSON.stringify(data)}`);
  return data;
}

async function getAbbottCustomerData() {
  const query = "select companyname,email,overdueBalanceSearch,consolBalanceSearch from customer where companyName='Abbott Inc.'";
  const result = await querySuiteQL(query);
  return result.items ? result.items[0] : null;
}

async function getConsolDaysOverdueForAll() {
  const query = "SELECT id, consolDaysOverdue FROM customer";
  const result = await querySuiteQL(query);
  const map = {};
  (result.items || []).forEach(item => {
    map[String(item.id)] = item.consolDaysOverdue;
  });
  return map;
}

async function getCustomersByOverdueBalance(op, value) {
  const query = `SELECT id FROM customer WHERE overdueBalanceSearch ${op} ${value}`;
  const result = await querySuiteQL(query);
  const ids = (result.items || []).map(i => i.id);
  return ids;
}

function safe(val, fallback = '-') {
  return val !== undefined && val !== null && val !== '' ? val : fallback;
}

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
    overdueBalance: safe(c.overdueBalanceSearch),
    consolDaysOverdue: safe(c.consolDaysOverdue),
    dateCreated: c.dateCreated ? new Date(c.dateCreated).toLocaleDateString() : '-',
    lastModifiedDate: c.lastModifiedDate ? new Date(c.lastModifiedDate).toLocaleDateString() : '-',
  };
}

// customersToHtmlTable() replaced by shared utils/tableRenderer.dataToHtmlTable()
function customersToHtmlTable(rows) {
  const columns = [
    { key: 'id', label: 'Customer ID' },
    { key: 'entityId', label: 'Entity ID' },
    { key: 'companyName', label: 'Company Name' },
    { key: 'email', label: 'Email' },
    { key: 'phone', label: 'Phone' },
    { key: 'defaultAddress', label: 'Default Address' },
    { key: 'subsidiary', label: 'Subsidiary' },
    { key: 'status', label: 'Status' },
    { key: 'currency', label: 'Currency' },
    { key: 'customForm', label: 'Custom Form' },
    { key: 'overdueBalance', label: 'Overdue Balance' },
    { key: 'consolDaysOverdue', label: 'Consol Days Overdue' },
    { key: 'dateCreated', label: 'Date Created' },
    { key: 'lastModifiedDate', label: 'Last Modified Date' }
  ];
  return dataToHtmlTable(rows, { columns, title: 'Customers', numericCols: ['overdueBalance', 'consolDaysOverdue'] });
}

const width = 800;
const height = 600;
const chartJSNodeCanvas = new ChartJSNodeCanvas({ width, height, backgroundColour: 'white' });

async function generateOverdueGraphBase64() {
  const customersData = await getAllCustomers();
  const ids = (customersData.items || []).map(i => i.id);

  const customerNames = [];
  const overdueBalances = [];
  const errors = [];

  const batchSize = 1; // Process one at a time to avoid concurrency limits
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    const promises = batch.map(id => getCustomerData(id));
    const results = await Promise.allSettled(promises);
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        const data = result.value;
        const name = data.companyName || data.entityId || batch[index];
        const overdue = parseFloat(data.overdueBalanceSearch || 0);
        customerNames.push(name);
        overdueBalances.push(overdue);
      } else {
        errors.push(`❌ Error fetching customer ${batch[index]}: ${result.reason.message}\n`);
      }
    });
    // Add delay between requests to respect rate limits
    if (i + batchSize < ids.length) {
      await new Promise(resolve => setTimeout(resolve, 3000)); // 3 second delay
    }
  }

  if (!customerNames.length) {
    return { html: 'No customers found to graph.', errors };
  }

  const labelsWithBalances = customerNames.map((n, i) => `${n} ($${overdueBalances[i].toFixed(2)})`);
  const chartData = {
    type: 'bar',
    data: {
      labels: labelsWithBalances,
      datasets: [{
        label: 'Overdue Balance ($)',
        data: overdueBalances,
        backgroundColor: 'black',
        borderColor: 'black',
        borderWidth: 1
      }]
    },
    options: {
      plugins: {
        tooltip: {
          callbacks: {
            label: (ctx) => 'Overdue Balance: $' + ctx.parsed.y.toFixed(2)
          }
        }
      },
      scales: { y: { beginAtZero: true } }
    }
  };

  const image = await chartJSNodeCanvas.renderToBuffer(chartData);
  const base64 = image.toString('base64');
  const html = `<img src="data:image/png;base64,${base64}" alt="Overdue Balance Graph"><br><button onclick="const a = document.createElement('a'); a.href='data:image/png;base64,${base64}'; a.download='overdue_balance_graph.png'; a.click();" style="background-color: #004d40; color: white;">Download PNG</button>`;
  return { html, errors };
}

// ---------- Routes (REST) ----------
router.get('/customers', requireAuth, async (req, res) => {
  try {
    const customersData = await getAllCustomers();
    const ids = (customersData.items || []).map(i => i.id);

    const customers = [];
    const errors = [];
    const consolDaysMap = await getConsolDaysOverdueForAll();
    for (const id of ids) {
      try {
        const c = await getCustomerData(id);
        c.consolDaysOverdue = consolDaysMap[String(c.id)] || '-';
        customers.push(c);
      } catch (e) {
        errors.push(`❌ ${e.message}\n`);
      }
      // Add delay between requests to respect rate limits
      if (ids.indexOf(id) < ids.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 3000)); // 3 second delay
      }
    }

    if (!customers.length) {
      return res.send('<h3>No customers found.</h3>');
    }

    // Build HTML using shared table renderer
    const rows = customers.map(customerToRowObj);
    const tableHtml = customersToHtmlTable(rows);

    const fullHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Customer List</title>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <style>body{font-family:'Segoe UI',sans-serif;margin:40px 20px;max-width:1400px;margin:auto;}</style>
      </head>
      <body>
        <div style="text-align:center;margin-bottom:30px;">
          <h1 style="color:#004d40;margin:0;">Customer Directory</h1>
          <p style="color:#666;margin:5px 0 0 0;">Total: ${customers.length} customers</p>
          <a href="/customers/export/xlsx" style="display:inline-block;margin-top:15px;padding:12px 24px;background:#4CAF50;color:white;text-decoration:none;border-radius:6px;font-weight:600;">📊 Export All to XLSX</a>
        </div>
        ${tableHtml}
        ${errors.length ? '<div style="margin-top:30px;padding:20px;background:#fff3cd;border:1px solid #ffeaa7;border-radius:8px;"><h3 style="color:#856404;">⚠️ Errors:</h3><pre style="margin:0;color:#856404;">' + errors.join('\\n') + '</pre></div>' : ''}
      </body>
      </html>
    `;

    res.send(fullHtml);
  } catch (err) {
    console.error('GET /customers failed:', err);
    res.status(500).send('<h3>Failed to list customers.</h3>');
  }
});

router.get('/customers/:id', async (req, res) => {
  try {
    const data = await getCustomerData(req.params.id);
    const row = customerToRowObj(data);
    res.json({
      data,
      tableHtml: dataToHtmlTable([row], { title: 'Customer ' + req.params.id, showExport: false }),
      summary: { id: data.id, companyName: data.companyName }
    });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

router.get('/customers/search/by-name', async (req, res) => {
  try {
    const name = (req.query.name || '').trim();
    if (!name) return res.status(400).json({ error: 'name is required' });
    const data = await searchCustomerByName(name);
    if (!data) return res.status(404).json({ error: 'No customer found with that company name.' });
    res.json({ data });
  } catch (err) {
    res.status(500).json({ error: 'Search failed' });
  }
});

router.post('/suiteql', async (req, res) => {
  try {
    const { q } = req.body;
    if (!q) return res.status(400).json({ error: 'Query required' });
    const result = await querySuiteQL(q);
    res.json({ result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/customers/export/xlsx', requireAuth, async (req, res) => {
  try {
    const customersData = await getAllCustomers();
    const ids = (customersData.items || []).map(i => i.id);

    const customers = [];
    const consolDaysMap = await getConsolDaysOverdueForAll();
    for (const id of ids) {
      try {
        const c = await getCustomerData(id);
        c.consolDaysOverdue = consolDaysMap[String(c.id)] || '-';
        customers.push(c);
      } catch (e) {
        // Skip errors for export
      }
      // Add delay between requests to respect rate limits
      if (ids.indexOf(id) < ids.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 3000)); // 3 second delay
      }
    }

    if (!customers.length) {
      return res.status(404).send('No customers found.');
    }

    // Prepare data for XLSX
    const data = customers.map(customer => {
      const defaultAddress = typeof customer.defaultAddress === 'string'
        ? customer.defaultAddress
        : (customer.defaultAddress
            ? `${customer.defaultAddress.address1 || ''} ${customer.defaultAddress.city || ''} ${customer.defaultAddress.state || ''} ${customer.defaultAddress.zip || ''} ${customer.defaultAddress.country || ''}`.trim()
            : '-');

      return {
        'Customer ID': safe(customer.id),
        'Entity ID': safe(customer.entityId),
        'Company Name': safe(customer.companyName),
        'Email': safe(customer.email),
        'Phone': safe(customer.phone),
        'Default Address': defaultAddress,
        'Subsidiary': safe(customer.subsidiary?.refName),
        'Status': safe(customer.status),
        'Currency': safe(customer.currency?.refName),
        'Custom Form': safe(customer.customForm?.refName),
        'Consol Days Overdue': safe(customer.consolDaysOverdue),
        'Date Created': customer.dateCreated ? new Date(customer.dateCreated).toLocaleDateString() : '-',
        'Last Modified Date': customer.lastModifiedDate ? new Date(customer.lastModifiedDate).toLocaleDateString() : '-',
      };
    });

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Customers');

    // Set headers for download
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename=customers.xlsx');

    // Write to response
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.send(buffer);
  } catch (err) {
    console.error('Export to XLSX failed:', err);
    res.status(500).send('Failed to export customers.');
  }
});

router.get('/customers/export/csv', async (req, res) => {
  try {
    const customersData = await getAllCustomers();
    const ids = (customersData.items || []).map(i => i.id);

    const customers = [];
    const consolDaysMap = await getConsolDaysOverdueForAll();
    for (const id of ids) {
      try {
        const c = await getCustomerData(id);
        c.consolDaysOverdue = consolDaysMap[String(c.id)] || '-';
        customers.push(c);
      } catch (e) {
        // Skip errors for export
      }
      // Add delay between requests to respect rate limits
      if (ids.indexOf(id) < ids.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 3000)); // 3 second delay
      }
    }

    if (!customers.length) {
      return res.status(404).send('No customers found.');
    }

    // Prepare data for CSV
    const data = customers.map(customer => {
      const defaultAddress = typeof customer.defaultAddress === 'string'
        ? customer.defaultAddress
        : (customer.defaultAddress
            ? `${customer.defaultAddress.address1 || ''} ${customer.defaultAddress.city || ''} ${customer.defaultAddress.state || ''} ${customer.defaultAddress.zip || ''} ${customer.defaultAddress.country || ''}`.trim()
            : '-');

      return {
        'Customer ID': safe(customer.id),
        'Entity ID': safe(customer.entityId),
        'Company Name': safe(customer.companyName),
        'Email': safe(customer.email),
        'Phone': safe(customer.phone),
        'Default Address': defaultAddress,
        'Subsidiary': safe(customer.subsidiary?.refName),
        'Status': safe(customer.status),
        'Currency': safe(customer.currency?.refName),
        'Custom Form': safe(customer.customForm?.refName),
        'Overdue Balance': safe(customer.overdueBalanceSearch),
        'Consol Days Overdue': safe(customer.consolDaysOverdue),
        'Date Created': customer.dateCreated ? new Date(customer.dateCreated).toLocaleDateString() : '-',
        'Last Modified Date': customer.lastModifiedDate ? new Date(customer.lastModifiedDate).toLocaleDateString() : '-',
      };
    });

    const ws = XLSX.utils.json_to_sheet(data);
    const csv = XLSX.utils.sheet_to_csv(ws);

    // Set headers for download
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=customers.csv');

    // Write to response
    res.send(csv);
  } catch (err) {
    console.error('Export to CSV failed:', err);
    res.status(500).send('Failed to export customers.');
  }
});

// Routes for overdue balance queries
router.get('/customers/overdue/gt/:amount', requireAuth, async (req, res) => {
  try {
    const amount = parseFloat(req.params.amount);
    if (isNaN(amount)) return res.status(400).send('<h3>Invalid amount.</h3>');

    const ids = await getCustomersByOverdueBalance('>', amount);
    if (!ids.length) return res.send('<h3>No customers found with overdue balance greater than ' + amount + '.</h3>');

    const customers = [];
    const errors = [];
    const consolDaysMap = await getConsolDaysOverdueForAll();
    for (const id of ids) {
      try {
        const c = await getCustomerData(id);
        c.consolDaysOverdue = consolDaysMap[String(c.id)] || '-';
        customers.push(c);
      } catch (e) {
        errors.push(`❌ ${e.message}\n`);
      }
      // Add delay between requests to respect rate limits
      if (ids.indexOf(id) < ids.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 3000)); // 3 second delay
      }
    }

    const rows = customers.map(customerToRowObj);
    const tableHtml = customersToHtmlTable(rows);

    let html = `
      <html>
      <head>
        <title>Customers with Overdue Balance > ${amount}</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 20px; }
          .table-container { overflow-x: auto; margin-top: 20px; }
          table { border-collapse: collapse; width: 100%; min-width: 1200px; }
          th, td { border: 1px solid #999; padding: 8px; text-align: left; white-space: nowrap; }
          th { background-color: #f2f2f2; }
        </style>
      </head>
      <body>
        <h2>Customers with Overdue Balance > ${amount}</h2>
        <div class="table-container">${tableHtml}</div>
        ${errors.length ? '<h3>Errors:</h3><pre>' + errors.join('') + '</pre>' : ''}
      </body>
      </html>
    `;

    res.send(html);
  } catch (err) {
    console.error('GET /customers/overdue/gt/:amount failed:', err);
    res.status(500).send('<h3>Failed to list customers.</h3>');
  }
});

router.get('/customers/overdue/lt/:amount', async (req, res) => {
  try {
    const amount = parseFloat(req.params.amount);
    if (isNaN(amount)) return res.status(400).send('<h3>Invalid amount.</h3>');

    const ids = await getCustomersByOverdueBalance('<', amount);
    if (!ids.length) return res.send('<h3>No customers found with overdue balance less than ' + amount + '.</h3>');

    const customers = [];
    const errors = [];
    const consolDaysMap = await getConsolDaysOverdueForAll();
    for (const id of ids) {
      try {
        const c = await getCustomerData(id);
        c.consolDaysOverdue = consolDaysMap[String(c.id)] || '-';
        customers.push(c);
      } catch (e) {
        errors.push(`❌ ${e.message}\n`);
      }
    }

    const rows = customers.map(customerToRowObj);
    const tableHtml = customersToHtmlTable(rows);

    let html = `
      <html>
      <head>
        <title>Customers with Overdue Balance < ${amount}</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 20px; }
          .table-container { overflow-x: auto; margin-top: 20px; }
          table { border-collapse: collapse; width: 100%; min-width: 1200px; }
          th, td { border: 1px solid #999; padding: 8px; text-align: left; white-space: nowrap; }
          th { background-color: #f2f2f2; }
        </style>
      </head>
      <body>
        <h2>Customers with Overdue Balance < ${amount}</h2>
        <div class="table-container">${tableHtml}</div>
        ${errors.length ? '<h3>Errors:</h3><pre>' + errors.join('') + '</pre>' : ''}
      </body>
      </html>
    `;

    res.send(html);
  } catch (err) {
    console.error('GET /customers/overdue/lt/:amount failed:', err);
    res.status(500).send('<h3>Failed to list customers.</h3>');
  }
});

router.get('/customers/overdue/eq/:amount', async (req, res) => {
  try {
    const amount = parseFloat(req.params.amount);
    if (isNaN(amount)) return res.status(400).send('<h3>Invalid amount.</h3>');

    const ids = await getCustomersByOverdueBalance('=', amount);
    if (!ids.length) return res.send('<h3>No customers found with overdue balance equal to ' + amount + '.</h3>');

    const customers = [];
    const errors = [];
    const consolDaysMap = await getConsolDaysOverdueForAll();
    for (const id of ids) {
      try {
        const c = await getCustomerData(id);
        c.consolDaysOverdue = consolDaysMap[String(c.id)] || '-';
        customers.push(c);
      } catch (e) {
        errors.push(`❌ ${e.message}\n`);
      }
      // Add delay between requests to respect rate limits
      if (ids.indexOf(id) < ids.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 3000)); // 3 second delay
      }
    }

    const rows = customers.map(customerToRowObj);
    const tableHtml = customersToHtmlTable(rows);

    let html = `
      <html>
      <head>
        <title>Customers with Overdue Balance = ${amount}</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 20px; }
          .table-container { overflow-x: auto; margin-top: 20px; }
          table { border-collapse: collapse; width: 100%; min-width: 1200px; }
          th, td { border: 1px solid #999; padding: 8px; text-align: left; white-space: nowrap; }
          th { background-color: #f2f2f2; }
        </style>
      </head>
      <body>
        <h2>Customers with Overdue Balance = ${amount}</h2>
        <div class="table-container">${tableHtml}</div>
        ${errors.length ? '<h3>Errors:</h3><pre>' + errors.join('') + '</pre>' : ''}
      </body>
      </html>
    `;

    res.send(html);
  } catch (err) {
    console.error('GET /customers/overdue/eq/:amount failed:', err);
    res.status(500).send('<h3>Failed to list customers.</h3>');
  }
});

// ---------- Exports ----------
module.exports = {
  router,
  getCustomerData,
  getAllCustomers,
  searchCustomerByName,
  querySuiteQL,
  getAbbottCustomerData,
  getConsolDaysOverdueForAll,
  getCustomersByOverdueBalance,
  generateOverdueGraphBase64,
  customerToRowObj,
  customersToHtmlTable,
};
