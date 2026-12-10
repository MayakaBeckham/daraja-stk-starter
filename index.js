require('dotenv').config();
const express = require('express');
const axios = require('axios');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 5000;
const BASE_URL =
  process.env.DARAJA_ENV === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke';

// Middleware: Request Safaricom OAuth access token
const generateToken = async (req, res, next) => {
  try {
    const auth = Buffer.from(
      `${process.env.CONSUMER_KEY}:${process.env.CONSUMER_SECRET}`
    ).toString('base64');

    const response = await axios.get(
      `${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`,
      {
        headers: { Authorization: `Basic ${auth}` },
      }
    );

    req.accessToken = response.data.access_token;
    next();
  } catch (error) {
    res.status(500).json({
      error: 'Failed to generate Daraja access token',
      details: error.response?.data || error.message,
    });
  }
};

// Health check route
app.get('/', (req, res) => {
  res.json({ status: 'Daraja STK Push Boilerplate Running' });
});

// Test token generation endpoint
app.get('/api/mpesa/token', generateToken, (req, res) => {
  res.json({ access_token: req.accessToken });
});

// Scaffolded STK Push route (next milestone)
app.post('/api/mpesa/stkpush', generateToken, async (req, res) => {
  const { phone, amount } = req.body;
  // TODO: Format timestamp (YYYYMMDDHHmmss), build Base64 password, and POST to /mpesa/stkpush/v1/processrequest
  res.status(501).json({
    message: 'STK Push endpoint scaffolded',
    received: { phone, amount },
  });
});

app.listen(PORT, () => console.log(`Server listening on port ${PORT}`));