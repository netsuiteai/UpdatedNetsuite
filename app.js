const express = require('express');
const cookieParser = require('cookie-parser');
const dotenv = require('dotenv');
dotenv.config({ path: './.env' }); // Ensure dotenv is loading the .env file
console.log('DB_URL:', process.env.DB_URL);

const { pool, migrate } = require('./db');
const { requireAuth } = require('./auth');
const { chatView } = require('./views');

const authRoutes = require('./routes/authRoutes');
const chatRoutes = require('./routes/chatRoutes');
const { router: customerRoutes } = require('./routes/customerRoutes');
const { router: inventoryRoutes } = require('./routes/inventoryRoutes'); // ⬅️ NEW
const { router: salesRoutes } = require('./routes/Sales'); // ⬅️ NEW
const { router: workOrderRoutes } = require('./routes/WorkOrder'); // ⬅️ NEW

const app = express();
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(cookieParser());
app.use(express.static('Assets'));

const PORT = process.env.PORT || 3000;

// Function to get inventory items (DB-backed)
async function getInventoryItems() {
  try {
    const res = await pool.query('SELECT * FROM inventory_items');
    console.log(res.rows);
    return res.rows;
  } catch (err) {
    console.error('Error fetching inventory items:', err.stack);
    throw err;
  }
}

// Routes
app.use(authRoutes);
app.use(chatRoutes);       // exposes POST /api/chat
app.use(customerRoutes);   // exposes GET /customers, /customers/:id, /customers/search/by-name
app.use(inventoryRoutes);  // ⬅️ exposes GET /inventory/items, /inventory/items/:id, /inventory/graph
app.use('/sales', salesRoutes);  // ⬅️ exposes GET /sales/:id
app.use('/workOrder', workOrderRoutes);  // ⬅️ exposes GET /workOrder/:id

// DB-backed inventory items (separate from NetSuite routes)
app.get('/inventory-items', async (req, res) => {
  try {
    const items = await getInventoryItems();
    const tableHtml = dataToHtmlTable(items, { 
      title: 'Inventory Items (Local DB)', 
      numericCols: ['Cost'] 
    });
    res.json({ 
      tableHtml,
      data: items,
      count: items.length 
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch inventory items' });
  }
});

// Default route
app.get('/', requireAuth, (req, res) => {
  return res.send(chatView(req.user.name, req.user.email));
});

// Boot
(async () => {
  try {
    await migrate();
    app.listen(PORT, () =>
      console.log(`\n✅ Server running on http://localhost:${PORT}`)
    );
  } catch (err) {
    console.error('Failed to start:', err.stack);
    process.exit(1);
  }
})();
