const express = require('express');
const app = express();
const port = process.env.PORT || 3001;

app.get('/', (req, res) => {
  res.json({ ok: true, message: 'Test server working' });
});

app.get('/api/weight_records', (req, res) => {
  res.json([]);
});

app.listen(port, () => {
  console.log(`Test server running on port ${port}`);
});
