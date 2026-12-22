import express from "express";
import {
  searchStocksController,
  buyStockController,
  getStockDetailsController,
  sellStockController,
  checkTradeEligibilityController
} from "../controllers/stocks.controller.js";

import { verifyToken } from "../middleware/auth.middleware.js";

const router = express.Router();

// 🔍 SEARCH
router.get("/search", searchStocksController);

router.get("/details", getStockDetailsController);

// 🔍 PRE-FLIGHT TRADE CHECK
router.post("/trade-check", verifyToken, checkTradeEligibilityController);

// 🔥 BUY STOCK
router.post("/buy", verifyToken, buyStockController);

// 🔥 SELL STOCK
router.post("/sell", verifyToken, sellStockController);

export default router;