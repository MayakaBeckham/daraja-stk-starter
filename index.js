require("dotenv").config();
const express = require("express");
const axios = require("axios");

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 5000;
const BASE_URL = process.env.DARAJA_BASE_URL || "https://sandbox.safaricom.co.ke";

// In-memory store keyed by CheckoutRequestID (swap for a DB in production)
const transactions = new Map();

function formatKenyanPhone(phone) {
  const cleaned = String(phone).trim().replace(/\s+/g, "");
  if (/^254[17]\d{8}$/.test(cleaned)) return cleaned;
  if (/^\+254[17]\d{8}$/.test(cleaned)) return cleaned.slice(1);
  if (/^0[17]\d{8}$/.test(cleaned)) return `254${cleaned.slice(1)}`;
  return null;
}

function getTimestamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return (
    now.getFullYear().toString() +
    pad(now.getMonth() + 1) +
    pad(now.getDate()) +
    pad(now.getHours()) +
    pad(now.getMinutes()) +
    pad(now.getSeconds())
  );
}

function buildPassword(shortCode, passkey, timestamp) {
  return Buffer.from(`${shortCode}${passkey}${timestamp}`).toString("base64");
}

async function getAccessToken() {
  const auth = Buffer.from(
    `${process.env.CONSUMER_KEY}:${process.env.CONSUMER_SECRET}`
  ).toString("base64");

  const { data } = await axios.get(
    `${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`,
    { headers: { Authorization: `Basic ${auth}` } }
  );
  return data.access_token;
}

app.get("/", (req, res) => {
  res.json({ status: "Daraja STK Push Boilerplate Running" });
});

app.post("/api/mpesa/stkpush", async (req, res) => {
  try {
    const { phoneNumber, amount, accountReference, transactionDesc } = req.body;
    const formattedPhone = formatKenyanPhone(phoneNumber);
    const parsedAmount = Number(amount);

    if (!formattedPhone) {
      return res.status(400).json({
        error: "Invalid Kenyan phone number. Use 07..., 01..., or 254...",
      });
    }

    if (!Number.isFinite(parsedAmount) || parsedAmount < 1) {
      return res.status(400).json({
        error: "Amount must be a positive whole number.",
      });
    }

    const shortCode = process.env.SHORTCODE || "174379";
    const passkey = process.env.PASSKEY;
    const callbackUrl = process.env.CALLBACK_URL;

    if (!passkey || !callbackUrl) {
      return res.status(500).json({
        error: "Missing PASSKEY or CALLBACK_URL in environment variables.",
      });
    }

    const token = await getAccessToken();
    const timestamp = getTimestamp();
    const password = buildPassword(shortCode, passkey, timestamp);
    const roundedAmount = Math.round(parsedAmount);
    const safeAccountRef = (accountReference || "StarterOrder").slice(0, 12);
    const safeDesc = (transactionDesc || "STK Push Payment").slice(0, 13);

    const payload = {
      BusinessShortCode: shortCode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: "CustomerPayBillOnline",
      Amount: roundedAmount,
      PartyA: formattedPhone,
      PartyB: shortCode,
      PhoneNumber: formattedPhone,
      CallBackURL: callbackUrl,
      AccountReference: safeAccountRef,
      TransactionDesc: safeDesc,
    };

    const { data } = await axios.post(
      `${BASE_URL}/mpesa/stkpush/v1/processrequest`,
      payload,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      }
    );

    if (data.CheckoutRequestID) {
      transactions.set(data.CheckoutRequestID, {
        checkoutRequestId: data.CheckoutRequestID,
        merchantRequestId: data.MerchantRequestID || null,
        phoneNumber: formattedPhone,
        amount: roundedAmount,
        accountReference: safeAccountRef,
        status: "PENDING",
        resultCode: null,
        resultDesc: null,
        receiptNumber: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }

    return res.status(200).json({
      success: true,
      phoneNumber: formattedPhone,
      darajaResponse: data,
    });
  } catch (err) {
    const status = err.response?.status || 500;
    return res.status(status).json({
      success: false,
      error: err.response?.data || err.message,
    });
  }
});

app.post("/api/mpesa/callback", (req, res) => {
  const callback = req.body?.Body?.stkCallback;

  if (!callback) {
    console.log("Received unexpected callback payload:", req.body);
    return res.status(200).json({ ResultCode: 0, ResultDesc: "Accepted" });
  }

  const { CheckoutRequestID, ResultCode, ResultDesc, CallbackMetadata } = callback;
  let receiptNumber = null;

  if (ResultCode === 0 && CallbackMetadata?.Item) {
    const receiptItem = CallbackMetadata.Item.find(
      (item) => item.Name === "MpesaReceiptNumber"
    );
    receiptNumber = receiptItem?.Value || null;
  }

  const existing = transactions.get(CheckoutRequestID);
  const updatedRecord = {
    ...(existing || {
      checkoutRequestId: CheckoutRequestID,
      createdAt: new Date().toISOString(),
    }),
    status: ResultCode === 0 ? "PAID" : "FAILED",
    resultCode: ResultCode,
    resultDesc: ResultDesc,
    receiptNumber,
    updatedAt: new Date().toISOString(),
  };

  if (CheckoutRequestID) {
    transactions.set(CheckoutRequestID, updatedRecord);
  }

  console.log("STK Callback Received:", {
    CheckoutRequestID,
    status: updatedRecord.status,
    ResultCode,
    ResultDesc,
    receiptNumber,
  });

  return res.status(200).json({
    ResultCode: 0,
    ResultDesc: "Callback received successfully",
  });
});

app.get("/api/mpesa/status/:checkoutRequestId", (req, res) => {
  const record = transactions.get(req.params.checkoutRequestId);
  if (!record) {
    return res.status(404).json({
      found: false,
      error: "Transaction not found",
    });
  }
  return res.status(200).json({
    found: true,
    transaction: record,
  });
});

app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});