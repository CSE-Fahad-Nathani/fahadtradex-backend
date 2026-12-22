import {
  searchStocks,
  buyStockService,
  getStockByScrip,
  checkTradeEligibilityService
} from "../services/stocks.service.js";
import { sendTradeConfirmationEmail } from "../services/email.service.js";

const sendTradeEmailSafe = async ({ email, trade }) => {
  try {
    if (!email) {
      console.warn("TRADE EMAIL skipped: no recipient email on request/JWT");
      return;
    }
    if (!trade) {
      console.warn("TRADE EMAIL skipped: missing trade data");
      return;
    }
    const result = await sendTradeConfirmationEmail({
      to: email,
      type: trade.type,
      name: trade.name,
      symbol: trade.symbol,
      exch: trade.exch,
      price: trade.price,
      quantity: trade.quantity,
      lots: trade.lots,
      totalValue: trade.totalValue,
      pnl: trade.pnl,
    });
    if (result?.success) {
      console.log(`TRADE EMAIL sent: ${trade.type} → ${email}`);
    }
  } catch (err) {
    console.error("TRADE EMAIL SAFE WRAPPER ERROR:", err?.message || err);
  }
};




// 🔍 SEARCH STOCKS (existing)
export const searchStocksController = async (req, res) => {
  try {
    const { name, exch = "ALL" } = req.query;

    const data = await searchStocks({ name, exch });

    return res.json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    console.error("Search Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

export const getStockDetailsController = async (req, res) => {
  try {
    const { scripCode, exch, exchType } = req.query;

    if (!scripCode || !exch || !exchType) {
      return res.status(400).json({
        success: false,
        message: "Missing required params",
      });
    }

    const data = await getStockByScrip({
      scripCode,
      exch,
      exchType,
    });

    if (!data) {
      return res.status(404).json({
        success: false,
        message: "Stock not found",
      });
    }

    return res.json({
      success: true,
      data,
    });

  } catch (error) {
    console.error("Stock Details Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};


// 🔥 BUY STOCK (EQ + MCX)
export const buyStockController = async (req, res) => {
  try {
    const userId = req.user.userId;
    const payload = req.body;

    const isMCX = payload.Exch === "M";

    // 🔹 Validation
    if (
      !payload.ScripCode ||
      !payload.Exch ||
      !payload.ExchType ||
      !payload.symbol ||
      !payload.name ||
      !payload.LTP
    ) {
      return res.status(400).json({
        status: "FAILED",
        message: "Missing required fields"
      });
    }

    if (isMCX) {
      if (!payload.lots || !payload.multiplier) {
        return res.status(400).json({
          status: "FAILED",
          message: "Missing lots or multiplier for MCX" 
        });
      }
    } else {
      if (!payload.Quantity) {
        return res.status(400).json({
          status: "FAILED",
          message: "Quantity required"
        });
      }
    }

    if (payload.LTP <= 0) {
      return res.status(400).json({
        status: "FAILED",
        message: "Invalid Price"
      });
    }

    const result = await buyStockService({
      userId,
      payload
    });

    if (result?.status === "SUCCESS") {
      const email = payload.email || req.user?.email;
      sendTradeEmailSafe({ email, trade: result.data });
    }

    return res.status(result.statusCode).json(result);

  } catch (error) {
    console.error("BUY CONTROLLER ERROR:", error);

    return res.status(500).json({
      status: "FAILED",
      message: "Internal server error"
    });
  }
};

export const sellStockController = async (req, res) => {
  try {
    const userId = req.user.userId;
    const payload = req.body;

    const isMCX = payload.Exch === "M";

    // 🔹 Basic Validation
    if (
      !payload.ScripCode ||
      !payload.Exch ||
      !payload.ExchType ||
      !payload.symbol ||
      !payload.name ||
      !payload.LTP
    ) {
      return res.status(400).json({
        status: "FAILED",
        message: "Missing required fields"
      });
    }

    if (isMCX) {
      if (!payload.lots || !payload.multiplier) {
        return res.status(400).json({
          status: "FAILED",
          message: "Missing lots or multiplier for MCX"
        });
      }
    } else {
      if (!payload.Quantity) {
        return res.status(400).json({
          status: "FAILED",
          message: "Quantity required"
        });
      }
    }

    if (payload.LTP <= 0) {
      return res.status(400).json({
        status: "FAILED",
        message: "Invalid Price"
      });
    }

    const { sellStockService } = await import("../services/stocks.service.js");

    const result = await sellStockService({
      userId,
      payload
    });

    if (result?.status === "SUCCESS") {
      const email = payload.email || req.user?.email;
      sendTradeEmailSafe({ email, trade: result.data });
    }

    return res.status(result.statusCode).json(result);

  } catch (error) {
    console.error("SELL CONTROLLER ERROR:", error);

    return res.status(500).json({
      status: "FAILED",
      message: "Internal server error"
    });
  }
};

// 🔍 PRE-FLIGHT TRADE CHECK (Market open + Sell holdings)
export const checkTradeEligibilityController = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { action = "BUY", Exch, ExchType = "C", ScripCode } = req.body || {};

    if (!Exch) {
      return res.status(400).json({
        success: false,
        message: "Missing required Exch parameter",
      });
    }

    if (String(action).toUpperCase() === "SELL" && !ScripCode) {
      return res.status(400).json({
        success: false,
        message: "Missing required ScripCode for SELL check",
      });
    }

    const result = await checkTradeEligibilityService({
      userId,
      payload: { action, Exch, ExchType, ScripCode },
    });

    return res.status(result.statusCode).json({
      success: result.success,
      data: result.data,
    });
  } catch (error) {
    console.error("TRADE CHECK CONTROLLER ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};
