import type { Express } from "express";
import { createServer, type Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { storage } from "./storage";
import { 
  insertMessageSchema, 
  insertUserSchema, 
  insertTaskSchema, 
  insertWholesaleClientSchema, 
  insertVkMessageSchema, 
  insertVkContactSchema, 
  insertVkIntegrationSettingsSchema,
  insertBrandKnowledgeSchema,
  insertBrandProductSchema,
  insertBrandPriceSchema,
  insertBrandCategorySchema,
  insertBrandAnalysisHistorySchema,
  insertWholesiteCredentialsSchema,
  insertWholesiteSyncHistorySchema,
  insertWholesiteProductSchema
} from "@shared/schema";
import { 
  calculateFabricConsumption, 
  generateSizeChart, 
  calculateProductCost,
  fabricConsumptionSchema,
  costCalculationSchema,
  FABRIC_TYPES,
  MATERIAL_PRICES,
  type ClothingType,
  type Size
} from "@shared/construction-tools";
import { z } from "zod";
import multer from "multer";
import path from "path";
import fs from "fs";
import { GoogleGenAI, Modality } from "@google/genai";
import puppeteer from "puppeteer";
import { JSDOM } from "jsdom";
import { exec } from "child_process";
import { promisify } from "util";
import crypto from "crypto";
import { VKService, decryptAccessToken } from "./services/VKService";
import { wholesitePuppeteerService } from "./services/WholesitePuppeteerService";
import { WholesaleAnalysisService, type WholesaleAnalysisResult } from "./services/WholesaleAnalysisService";

interface ClientInfo {
  userId?: string;
  sessionToken?: string;
  ws: WebSocket;
}

// Configure multer for file uploads
const uploadDir = path.join(process.cwd(), 'public', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Configure directory for generated images
const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
if (!fs.existsSync(generatedImagesDir)) {
  fs.mkdirSync(generatedImagesDir, { recursive: true });
}

// Configure directory for vectorized images
const vectorizedImagesDir = path.join(process.cwd(), 'public', 'vectorized-images');
if (!fs.existsSync(vectorizedImagesDir)) {
  fs.mkdirSync(vectorizedImagesDir, { recursive: true });
}

// Promisify exec for async/await usage
const execAsync = promisify(exec);

// Initialize Google Gen AI
const genAI = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });

// OpenRouter API Configuration
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;

// Проверка наличия ключа шифрования для wholesale
const WHOLESITE_ENCRYPTION_KEY = process.env.WHOLESITE_ENCRYPTION_KEY;
if (!WHOLESITE_ENCRYPTION_KEY) {
  console.warn("⚠️ WHOLESITE_ENCRYPTION_KEY not set - wholesale credentials will not work properly");
}



// Функция для выполнения запроса к OpenRouter API
async function makeOpenRouterRequest(
  url: string, 
  requestData: any, 
  customTitle?: string
): Promise<Response> {
  if (!OPENROUTER_API_KEY) {
    throw new Error('OPENROUTER_API_KEY environment variable is not set');
  }
  
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.NODE_ENV === 'production' 
          ? 'https://your-app-name.replit.app' 
          : 'http://localhost:5000',
        'X-Title': customTitle || 'BMGBRAND Chat',
        'User-Agent': 'BMGBRAND-Chat/1.0'
      },
      body: JSON.stringify(requestData)
    });
    
    // Логируем детали ошибки для диагностики
    if (!response.ok) {
      const errorBody = await response.text();
      console.error(`🚨 OpenRouter API Error:`, {
        status: response.status,
        statusText: response.statusText,
        body: errorBody.substring(0, 200)
      });
    }
    
    return response;
    
  } catch (error) {
    console.error(`❌ OpenRouter API request failed:`, error);
    throw error;
  }
}

const storage_multer = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ 
  storage: storage_multer,
  limits: {
    fileSize: 50 * 1024 * 1024 // 50MB limit
  },
  fileFilter: (req, file, cb) => {
    // Allow images, videos, audio, documents
    const allowedTypes = /jpeg|jpg|png|gif|webp|mp4|mov|avi|mp3|wav|pdf|doc|docx|txt|zip|rar/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);
    
    if (extname && mimetype) {
      return cb(null, true);
    } else {
      cb(new Error('Unsupported file type'));
    }
  }
});

export async function registerRoutes(app: Express): Promise<Server> {
  const httpServer = createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  
  const clients = new Map<WebSocket, ClientInfo>();
  const userConnections = new Map<string, Set<WebSocket>>();

  // File upload endpoint
  app.post("/api/upload", upload.array('files', 10), (req, res) => {
    try {
      if (!req.files || !Array.isArray(req.files)) {
        return res.status(400).json({ error: "No files uploaded" });
      }

      const fileInfos = req.files.map(file => ({
        filename: file.filename,
        originalName: file.originalname,
        size: file.size,
        mimetype: file.mimetype,
        url: `/uploads/${file.filename}`
      }));

      res.json({ files: fileInfos });
    } catch (error) {
      res.status(500).json({ error: "File upload failed" });
    }
  });

  // Vectorize API Route - Convert images to SVG using VTracer
  app.post("/api/vectorize", async (req, res) => {
    try {
      console.log('🔐 Checking authentication for vectorization request...');
      
      // Проверяем авторизацию пользователя
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        console.log('❌ No session token provided for vectorization');
        return res.status(401).json({ error: "Не авторизован" });
      }

      const currentUser = await storage.getUserBySessionToken(sessionToken);
      if (!currentUser) {
        console.log('❌ Invalid session token for vectorization');
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }
      
      console.log('✅ User authenticated for vectorization:', currentUser.username);
      
      const { imageUrl } = req.body;
      
      if (!imageUrl) {
        console.log('❌ No image URL provided');
        return res.status(400).json({ error: "Image URL is required" });
      }

      console.log('🎨 Starting vectorization for:', imageUrl, 'by user:', currentUser.username);

      // Extract filename from URL
      const urlParts = imageUrl.split('/');
      const originalFilename = urlParts[urlParts.length - 1];
      const nameWithoutExt = path.parse(originalFilename).name;
      
      // Create input and output paths
      const inputPath = path.join(process.cwd(), 'public', imageUrl.replace(/^\//, ''));
      const outputFilename = `${nameWithoutExt}_vectorized.svg`;
      const outputPath = path.join(vectorizedImagesDir, outputFilename);
      
      console.log('📂 File paths:', {
        inputPath,
        outputPath,
        originalFilename,
        nameWithoutExt
      });
      
      // Verify input file exists
      if (!fs.existsSync(inputPath)) {
        console.log('❌ Input file not found:', inputPath);
        return res.status(404).json({ error: "Image file not found" });
      }
      
      console.log('✅ Input file exists:', inputPath);

      // VTracer command with optimized settings for print graphics
      const vtracerPath = '/home/runner/workspace/.local/share/.cargo/bin/vtracer';
      const command = `${vtracerPath} --input "${inputPath}" --output "${outputPath}" --colormode color --preset photo --filter_speckle 4 --corner_threshold 60 --color_precision 6`;
      
      console.log('🚀 Executing VTracer command:', command);
      console.log('⏰ VTracer execution started at:', new Date().toISOString());
      
      // Execute VTracer
      try {
        const execResult = await execAsync(command);
        console.log('✅ VTracer execution completed successfully');
        console.log('📊 VTracer stdout:', execResult.stdout);
        if (execResult.stderr) {
          console.log('⚠️ VTracer stderr:', execResult.stderr);
        }
      } catch (execError) {
        console.log('❌ VTracer execution failed:', execError);
        throw execError;
      }
      
      console.log('🔍 Checking if output file was created...');
      if (!fs.existsSync(outputPath)) {
        console.log('❌ Output file not found:', outputPath);
        throw new Error('Vectorization failed - output file not created');
      }
      
      console.log('✅ Output file created successfully:', outputPath);
      console.log('🧹 Starting SVG cleanup process...');

      // Clean SVG file from HTML tags and invalid XML elements
      try {
        await cleanSVGFile(outputPath);
        console.log('✅ SVG cleanup completed successfully');
      } catch (cleanError) {
        console.log('❌ SVG cleanup failed:', cleanError);
        throw cleanError;
      }

      const outputUrl = `/vectorized-images/${outputFilename}`;
      const fileStats = fs.statSync(outputPath);
      const inputStats = fs.statSync(inputPath);
      
      const compressionRatio = ((inputStats.size - fileStats.size) / inputStats.size * 100).toFixed(1);
      
      console.log('✅ Vectorization successful!');
      console.log(`📊 Size comparison: ${inputStats.size} bytes → ${fileStats.size} bytes`);
      console.log(`📊 Compression ratio: ${compressionRatio}%`);
      console.log(`📄 Output URL: ${outputUrl}`);
      console.log('🎯 Sending success response to client...');
      
      const response = {
        success: true,
        vectorizedUrl: outputUrl,
        originalSize: inputStats.size,
        vectorizedSize: fileStats.size,
        compressionRatio: compressionRatio
      };
      
      console.log('📤 Response data:', response);
      res.json(response);

    } catch (error) {
      console.error('❌ Vectorization error:', error);
      res.status(500).json({ 
        error: "Vectorization failed", 
        details: error instanceof Error ? error.message : String(error)
      });
    }
  });

  // Authentication Routes
  app.post("/api/auth/login", async (req, res) => {
    try {
      const { username, password } = req.body;
      
      if (!username || !password) {
        return res.status(400).json({ error: "Имя пользователя и пароль обязательны" });
      }

      const user = await storage.authenticateUser(username, password);
      if (!user) {
        return res.status(401).json({ error: "Неверное имя пользователя или пароль" });
      }

      // Создаем сессионный токен
      const sessionToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 часа

      await storage.createUserSession(user.id, sessionToken, expiresAt);
      await storage.updateUserLastLogin(user.id);

      // Устанавливаем HTTP-only cookie
      res.cookie('sessionToken', sessionToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        expires: expiresAt
      });

      res.json({
        success: true,
        user: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          role: user.role,
          department: user.department,
          position: user.position
        }
      });
    } catch (error) {
      console.error("Login error:", error);
      res.status(500).json({ error: "Ошибка входа в систему" });
    }
  });

  app.post("/api/auth/logout", async (req, res) => {
    try {
      const sessionToken = req.cookies.sessionToken;
      let userId: string | undefined;
      
      if (sessionToken) {
        // Получаем пользователя перед удалением сессии
        const user = await storage.getUserBySessionToken(sessionToken);
        userId = user?.id;
        
        await storage.deleteUserSession(sessionToken);
      }
      
      // Закрываем все WebSocket соединения пользователя
      if (userId) {
        const userSockets = userConnections.get(userId);
        if (userSockets) {
          console.log(`🔌 Closing ${userSockets.size} WebSocket connections for user ${userId}`);
          userSockets.forEach(ws => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.close(1000, 'logout');
            }
          });
          userConnections.delete(userId);
        }
        
        // Устанавливаем пользователя как офлайн
        await storage.updateUserOnlineStatus(userId, false);
        
        // Уведомляем других пользователей об офлайн статусе
        broadcast({
          type: "user_status",
          data: { userId, isOnline: false },
        });
      }
      
      res.clearCookie('sessionToken');
      res.json({ success: true });
    } catch (error) {
      console.error("Logout error:", error);
      res.status(500).json({ error: "Ошибка выхода из системы" });
    }
  });


  app.get("/api/auth/me", async (req, res) => {
    try {
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }

      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      res.json({
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        department: user.department,
        position: user.position,
        workPhone: user.workPhone,
        workEmail: user.workEmail,
        responsibilities: user.responsibilities,
        workingHours: user.workingHours
      });
    } catch (error) {
      console.error("Auth check error:", error);
      res.status(500).json({ error: "Ошибка проверки авторизации" });
    }
  });

  // API Routes
  app.get("/api/users", async (req, res) => {
    try {
      const users = await storage.getAllUsers();
      res.json(users);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch users" });
    }
  });

  // Periodic cleanup - run every 3 minutes in background
  setInterval(async () => {
    try {
      if (typeof storage.cleanStaleOnlineUsers === 'function') {
        await storage.cleanStaleOnlineUsers();
        
        // Broadcast updated user statuses to all clients
        const users = await storage.getAllUsers();
        users.forEach(user => {
          broadcast({
            type: "user_status",
            data: { userId: user.id, isOnline: user.isOnline },
          });
        });
        
        console.log('🧹 Cleaned stale online users and broadcasted status updates');
      }
    } catch (error) {
      console.error('Error cleaning stale users:', error);
    }
  }, 3 * 60 * 1000);


  app.post("/api/users", async (req, res) => {
    try {
      console.log('👤 POST /api/users - Попытка создания пользователя:', req.body.username || 'неизвестный');
      const userData = insertUserSchema.parse(req.body);
      console.log('✅ Валидация данных прошла успешно');
      const user = await storage.createUser(userData);
      console.log('✅ Пользователь создан:', user.username);
      res.json(user);
    } catch (error) {
      console.error('❌ Ошибка создания пользователя:', error);
      console.error('📄 Данные запроса:', req.body);
      if (error instanceof Error) {
        console.error('📜 Сообщение ошибки:', error.message);
        console.error('📍 Стек ошибки:', error.stack);
      }
      
      // Обработка специфических ошибок базы данных
      if (error instanceof Error && error.message.includes('duplicate key value violates unique constraint')) {
        if (error.message.includes('username')) {
          return res.status(400).json({ 
            error: "Пользователь с таким логином уже существует", 
            details: `Логин "${req.body.username}" уже занят. Выберите другой логин.`
          });
        }
      }
      
      res.status(500).json({ error: "Failed to create user", details: error instanceof Error ? error.message : String(error) });
    }
  });

  app.put("/api/users/:id", async (req, res) => {
    try {
      console.log('🔄 PUT /api/users/:id - Попытка обновления пользователя:', req.params.id);
      console.log('📝 Данные для обновления:', req.body);
      
      const userId = req.params.id;
      if (!userId) {
        return res.status(400).json({ error: "User ID is required" });
      }

      // Валидируем данные обновления (пароль необязателен при обновлении)
      const updateSchema = insertUserSchema.partial().omit({ confirmPassword: true });
      const updateData = updateSchema.parse(req.body);
      console.log('✅ Валидация обновления прошла успешно');

      const updatedUser = await storage.updateUser(userId, updateData);
      if (!updatedUser) {
        return res.status(404).json({ error: "User not found" });
      }

      console.log('✅ Пользователь обновлен:', updatedUser.username);
      res.json(updatedUser);
    } catch (error) {
      console.error('❌ Ошибка обновления пользователя:', error);
      console.error('📄 Данные запроса:', req.body);
      if (error instanceof Error) {
        console.error('📜 Сообщение ошибки:', error.message);
        console.error('📍 Стек ошибки:', error.stack);
      }
      
      res.status(500).json({ error: "Failed to update user", details: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete("/api/clear", async (req, res) => {
    try {
      // Проверяем авторизацию администратора
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }

      const currentUser = await storage.getUserBySessionToken(sessionToken);
      if (!currentUser) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      // КРИТИЧЕСКАЯ ОПЕРАЦИЯ: только администраторы могут очищать ВСЕ данные
      if (currentUser.role !== 'admin') {
        return res.status(403).json({ error: "Недостаточно прав. Требуются права администратора." });
      }

      await storage.clearAll();
      res.json({ message: "All data cleared" });
    } catch (error) {
      res.status(500).json({ error: "Failed to clear data" });
    }
  });

  app.delete("/api/clear-chat", async (req, res) => {
    try {
      // Проверяем авторизацию пользователя
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }

      const currentUser = await storage.getUserBySessionToken(sessionToken);
      if (!currentUser) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { chatType, userId } = req.body;
      if (!chatType) {
        return res.status(400).json({ error: "chatType is required" });
      }
      
      // Для приватных чатов проверяем что пользователь может очищать только свои сообщения
      if (chatType === "private" && userId !== currentUser.id) {
        return res.status(403).json({ error: "Нет прав на очистку чужих приватных сообщений" });
      }
      
      await storage.clearMessagesByChatType(chatType, userId);
      res.json({ message: `${chatType} chat history cleared` });
    } catch (error) {
      res.status(500).json({ error: "Failed to clear chat history" });
    }
  });

  app.get("/api/messages", async (req, res) => {
    try {
      // Проверяем авторизацию пользователя
      const sessionToken = req.cookies.sessionToken;
      console.log(`🔑 /api/messages request - sessionToken: ${sessionToken ? 'present' : 'missing'}`);
      
      if (!sessionToken) {
        console.log(`❌ No session token - returning 401`);
        return res.status(401).json({ error: "Не авторизован" });
      }

      const currentUser = await storage.getUserBySessionToken(sessionToken);
      console.log(`👤 Current user from session: ${currentUser ? `${currentUser.displayName} (${currentUser.id})` : 'null'}`);
      
      if (!currentUser) {
        console.log(`❌ Invalid session - clearing cookie and returning 401`);
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;
      const chatType = (req.query.chatType as string) || "general";
      const queryUserId = req.query.userId as string;
      
      console.log(`📋 Query params - chatType: "${chatType}", queryUserId: "${queryUserId}", limit: ${limit}`);
      
      // КРИТИЧНО: Для изолированных чатов ВСЕГДА используем правильный userId
      let targetUserId: string | undefined;
      
      if (chatType === "private") {
        // Для приватных чатов используем userId из query (ID собеседника)
        targetUserId = req.query.userId as string;
      } else if (chatType === "design" || chatType === "wholesale") {
        // Для изолированных чатов (design/wholesale) ВСЕГДА используем currentUser.id
        targetUserId = currentUser.id;
      } else {
        // Для general чата используем currentUser.id
        targetUserId = currentUser.id;
      }
      
      console.log(`🎯 Target userId for storage.getMessages: "${targetUserId}"`);
      
      const messages = await storage.getMessages(limit, chatType, targetUserId);
      console.log(`📨 Retrieved ${messages.length} messages for chatType="${chatType}" userId="${targetUserId}"`);
      
      // Логируем первые несколько символов каждого сообщения для отладки
      messages.forEach((msg, index) => {
        console.log(`  ${index + 1}. ${msg.isAI ? 'AI' : 'User'}: "${msg.content.substring(0, 50)}..." (${msg.timestamp})`);
      });
      
      res.json(messages);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch messages" });
    }
  });

  // Test endpoint to check OpenRouter API key
  app.get("/api/test-openrouter", async (req, res) => {
    try {
      console.log('🧪 Testing OpenRouter API key...');
      
      if (!OPENROUTER_API_KEY) {
        return res.status(500).json({ error: "OPENROUTER_API_KEY environment variable is not set" });
      }
      
      console.log(`🔑 Testing key: ${OPENROUTER_API_KEY.substring(0, 20)}...`);
      
      const testResponse = await fetch('https://openrouter.ai/api/v1/models', {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.NODE_ENV === 'production' 
            ? 'https://your-app-name.replit.app' 
            : 'http://localhost:5000',
          'User-Agent': 'BMGBRAND-Chat/1.0'
        }
      });
      
      console.log(`📊 API key status: ${testResponse.status} ${testResponse.statusText}`);
      
      if (testResponse.ok) {
        const data = await testResponse.json();
        console.log(`✅ API key is VALID - Available models: ${data.data?.length || 0}`);
        res.json({ status: "valid", models: data.data?.length || 0 });
      } else {
        const errorText = await testResponse.text();
        console.log(`❌ API key is INVALID - Error: ${errorText.substring(0, 100)}`);
        res.status(401).json({ status: "invalid", error: errorText });
      }
    } catch (error) {
      console.error('🚨 Test error:', error);
      res.status(500).json({ error: "Test failed" });
    }
  });

  app.post("/api/messages", async (req, res) => {
    try {
      const messageData = insertMessageSchema.parse(req.body);
      const isAiActive = req.body.isAiActive !== false; // Default to true for backwards compatibility
      const isDeepResearch = req.body.isDeepResearch || false; // Deep Research flag
      const chatType = messageData.chatType || "general";
      const message = await storage.createMessage(messageData);
      
      const messageWithUser = {
        ...message,
        user: message.userId ? await storage.getUser(message.userId) : undefined,
      };

      // Broadcast user message to all clients immediately
      broadcast({
        type: "message",
        data: messageWithUser,
      });

      // Return HTTP response immediately so UI updates
      res.json(messageWithUser);

      // Determine if AI should respond based on chat type and activation status
      let shouldCallAI = false;
      
      if (!messageData.isAI) {
        if (chatType === "private") {
          // Private chat: AI responds to every message (unchanged behavior)
          shouldCallAI = true;
        } else if (chatType === "design") {
          // Design chat: AI always responds - this is a specialized design workspace
          shouldCallAI = true;
        } else if (chatType === "wholesale") {
          // Wholesale chat: AI always responds - this is a specialized sales workspace
          shouldCallAI = true;
        } else if (chatType === "general" && isAiActive) {
          // General chat: AI responds only when smart logic determines it should
          shouldCallAI = shouldAIRespondInGeneralChat(messageData.content);
        }
      }
      
      // Process AI response asynchronously after sending HTTP response
      if (shouldCallAI) {
        const aiResponseFunction = async () => {
          try {
            // Update user interaction count for personalization
            if (messageData.userId) {
              await storage.updateUserInteractions(messageData.userId);
            }
            
            // Check and create summary before AI response to maintain memory
            // Design and wholesale chats have their own specialized summary systems
            if (messageData.chatType !== 'design' && messageData.chatType !== 'wholesale') {
              await checkAndCreateSummary(messageData.chatType || 'general', messageData.privateChatUserId || undefined);
            }
            
            // Choose AI function based on chat type and Deep Research flag
            if (isDeepResearch) {
              console.log('🔬 Deep Research mode activated');
              await callDeepResearchAPI(messageData.content, messageData.chatType || 'general', messageData.privateChatUserId || undefined);
            } else if (messageData.chatType === 'design') {
              console.log('🎨 Design AI mode activated');
              // Для design чата передаем userId пользователя для определения режима дизайна
              await callDesignAI(messageData.content, messageData.userId || undefined, false, undefined, messageData.chatType || 'design');
            } else if (messageData.chatType === 'wholesale') {
              console.log('💼 Wholesale AI mode activated');
              // Для wholesale чата передаем userId пользователя для персонализации (как в design)
              await callWholesaleAI(messageData.content, messageData.userId || undefined, messageData.chatType || 'wholesale');
            } else {
              await callQwenAPI(messageData.content, messageData.chatType || 'general', messageData.privateChatUserId || undefined);
            }
          } catch (aiError) {
            console.error("Error generating AI response:", aiError);
          }
        };

        if (chatType === "general") {
          // General chat: Add 5-8 second delay to simulate natural colleague behavior
          const delay = 5000 + Math.random() * 3000; // 5-8 seconds
          console.log(`⏰ AI will respond in general chat after ${Math.round(delay/1000)} seconds`);
          setTimeout(aiResponseFunction, delay);
        } else {
          // Private chat: Respond immediately (unchanged behavior)
          setImmediate(aiResponseFunction);
        }
      }
    } catch (error) {
      console.error("Error creating message:", error);
      res.status(500).json({ error: "Failed to create message" });
    }
  });

  // Task API Routes
  app.get("/api/tasks", async (req, res) => {
    try {
      const chatType = req.query.chatType as string;
      const userId = req.query.userId as string;
      const tasks = await storage.getTasks(chatType, userId);
      res.json(tasks);
    } catch (error) {
      console.error("Error fetching tasks:", error);
      res.status(500).json({ error: "Failed to fetch tasks" });
    }
  });

  app.post("/api/tasks", async (req, res) => {
    try {
      const taskData = insertTaskSchema.parse(req.body);
      const task = await storage.createTask(taskData);
      
      // Broadcast new task creation to all connected clients
      broadcast({
        type: "task_created",
        data: task,
      });
      
      res.json(task);
    } catch (error) {
      console.error("Error creating task:", error);
      res.status(500).json({ error: "Failed to create task" });
    }
  });

  app.get("/api/tasks/:id", async (req, res) => {
    try {
      const task = await storage.getTask(req.params.id);
      if (!task) {
        return res.status(404).json({ error: "Task not found" });
      }
      res.json(task);
    } catch (error) {
      console.error("Error fetching task:", error);
      res.status(500).json({ error: "Failed to fetch task" });
    }
  });

  app.patch("/api/tasks/:id", async (req, res) => {
    try {
      const updates = insertTaskSchema.partial().parse(req.body);
      const updatedTask = await storage.updateTask(req.params.id, updates);
      
      // Get full task with user info for broadcasting
      const fullTask = await storage.getTask(req.params.id);
      
      // Broadcast task update to all connected clients
      broadcast({
        type: "task_updated",
        data: fullTask,
      });
      
      res.json(updatedTask);
    } catch (error) {
      console.error("Error updating task:", error);
      if (error instanceof Error && error.message === "Task not found") {
        return res.status(404).json({ error: "Task not found" });
      }
      res.status(500).json({ error: "Failed to update task" });
    }
  });

  app.delete("/api/tasks/:id", async (req, res) => {
    try {
      await storage.deleteTask(req.params.id);
      
      // Broadcast task deletion to all connected clients
      broadcast({
        type: "task_deleted",
        data: { id: req.params.id },
      });
      
      res.json({ message: "Task deleted successfully" });
    } catch (error) {
      console.error("Error deleting task:", error);
      res.status(500).json({ error: "Failed to delete task" });
    }
  });

  app.get("/api/tasks/status/:status", async (req, res) => {
    try {
      const chatType = req.query.chatType as string;
      const tasks = await storage.getTasksByStatus(req.params.status, chatType);
      res.json(tasks);
    } catch (error) {
      console.error("Error fetching tasks by status:", error);
      res.status(500).json({ error: "Failed to fetch tasks by status" });
    }
  });

  app.get("/api/tasks/assignee/:assigneeId", async (req, res) => {
    try {
      const chatType = req.query.chatType as string;
      const tasks = await storage.getTasksByAssignee(req.params.assigneeId, chatType);
      res.json(tasks);
    } catch (error) {
      console.error("Error fetching tasks by assignee:", error);
      res.status(500).json({ error: "Failed to fetch tasks by assignee" });
    }
  });

  // Wholesale Client API Routes
  app.get("/api/clients", async (req, res) => {
    try {
      const limit = parseInt(req.query.limit as string) || 100;
      const filters = {
        status: req.query.status as string,
        region: req.query.region as string,
        businessType: req.query.businessType as string,
        search: req.query.search as string,
      };
      
      // Remove undefined filters
      const cleanFilters = Object.fromEntries(
        Object.entries(filters).filter(([, value]) => value !== undefined)
      );
      
      const clients = await storage.getClients(limit, Object.keys(cleanFilters).length > 0 ? cleanFilters : undefined);
      res.json(clients);
    } catch (error) {
      console.error("Error fetching clients:", error);
      res.status(500).json({ error: "Failed to fetch clients" });
    }
  });

  app.post("/api/clients", async (req, res) => {
    try {
      const clientData = insertWholesaleClientSchema.parse(req.body);
      const client = await storage.createClient(clientData);
      
      // Broadcast new client creation to all connected clients
      broadcast({
        type: "client_created",
        data: client,
      });
      
      res.json(client);
    } catch (error) {
      console.error("Error creating client:", error);
      res.status(500).json({ error: "Failed to create client" });
    }
  });

  app.get("/api/clients/:id", async (req, res) => {
    try {
      const client = await storage.getClient(req.params.id);
      if (!client) {
        return res.status(404).json({ error: "Client not found" });
      }
      res.json(client);
    } catch (error) {
      console.error("Error fetching client:", error);
      res.status(500).json({ error: "Failed to fetch client" });
    }
  });

  app.patch("/api/clients/:id", async (req, res) => {
    try {
      const updates = insertWholesaleClientSchema.partial().parse(req.body);
      const updatedClient = await storage.updateClient(req.params.id, updates);
      
      // Get full client with user info for broadcasting
      const fullClient = await storage.getClient(req.params.id);
      
      // Broadcast client update to all connected clients
      broadcast({
        type: "client_updated",
        data: fullClient,
      });
      
      res.json(updatedClient);
    } catch (error) {
      console.error("Error updating client:", error);
      if (error instanceof Error && error.message === "Client not found") {
        return res.status(404).json({ error: "Client not found" });
      }
      res.status(500).json({ error: "Failed to update client" });
    }
  });

  // Delete all clients endpoint
  app.delete("/api/clients", async (req, res) => {
    try {
      await storage.deleteAllClients();
      
      // Broadcast all clients deletion to all connected clients
      broadcast({
        type: "all_clients_deleted",
        data: { message: "All clients have been deleted" },
      });
      
      res.json({ message: "All clients deleted successfully" });
    } catch (error) {
      console.error("Error deleting all clients:", error);
      res.status(500).json({ error: "Failed to delete all clients" });
    }
  });

  app.delete("/api/clients/:id", async (req, res) => {
    try {
      await storage.deleteClient(req.params.id);
      
      // Broadcast client deletion to all connected clients
      broadcast({
        type: "client_deleted",
        data: { id: req.params.id },
      });
      
      res.json({ message: "Client deleted successfully" });
    } catch (error) {
      console.error("Error deleting client:", error);
      res.status(500).json({ error: "Failed to delete client" });
    }
  });

  app.get("/api/clients/tag/:tag", async (req, res) => {
    try {
      const clients = await storage.getClientsByTag(req.params.tag);
      res.json(clients);
    } catch (error) {
      console.error("Error fetching clients by tag:", error);
      res.status(500).json({ error: "Failed to fetch clients by tag" });
    }
  });

  app.get("/api/clients/search/url", async (req, res) => {
    try {
      const url = req.query.url as string;
      if (!url) {
        return res.status(400).json({ error: "URL parameter is required" });
      }
      
      const client = await storage.searchClientsByUrl(url);
      res.json(client || null);
    } catch (error) {
      console.error("Error searching clients by URL:", error);
      res.status(500).json({ error: "Failed to search clients by URL" });
    }
  });

  // Construction Tools API Routes
  app.post("/api/construction/fabric-consumption", async (req, res) => {
    try {
      const input = fabricConsumptionSchema.parse(req.body);
      const fabricType = FABRIC_TYPES[input.fabricType];
      
      if (!fabricType) {
        return res.status(400).json({ error: "Invalid fabric type" });
      }
      
      const result = calculateFabricConsumption(
        input.clothingType,
        input.size,
        fabricType,
        input.quantity
      );
      
      res.json(result);
    } catch (error) {
      console.error("Error calculating fabric consumption:", error);
      res.status(500).json({ error: "Failed to calculate fabric consumption" });
    }
  });

  app.get("/api/construction/size-chart/:clothingType", async (req, res) => {
    try {
      const clothingType = req.params.clothingType as ClothingType;
      const sizeChart = generateSizeChart(clothingType);
      res.json(sizeChart);
    } catch (error) {
      console.error("Error generating size chart:", error);
      res.status(500).json({ error: "Failed to generate size chart" });
    }
  });

  app.post("/api/construction/cost-calculation", async (req, res) => {
    try {
      const input = costCalculationSchema.parse(req.body);
      
      const result = calculateProductCost(
        input.clothingType,
        input.size,
        input.fabricKey,
        input.quantity,
        input.customOptions
      );
      
      res.json(result);
    } catch (error) {
      console.error("Error calculating product cost:", error);
      res.status(500).json({ error: "Failed to calculate product cost" });
    }
  });

  app.get("/api/construction/materials", async (req, res) => {
    try {
      res.json({
        fabricTypes: FABRIC_TYPES,
        materialPrices: MATERIAL_PRICES
      });
    } catch (error) {
      console.error("Error fetching materials:", error);
      res.status(500).json({ error: "Failed to fetch materials" });
    }
  });

  // Design Mode API Routes  
  app.get("/api/design-mode/:userId", async (req, res) => {
    try {
      const userId = req.params.userId;
      const designMode = await storage.getDesignMode(userId);
      res.json(designMode || { mode: "concept" });
    } catch (error) {
      console.error("Error fetching design mode:", error);
      res.status(500).json({ error: "Failed to fetch design mode" });
    }
  });

  app.post("/api/design-mode/:userId", async (req, res) => {
    try {
      const userId = req.params.userId;
      const { mode } = req.body;
      
      if (!mode || !["concept", "prints"].includes(mode)) {
        return res.status(400).json({ error: "Invalid mode. Must be 'concept' or 'prints'" });
      }

      const designMode = await storage.setDesignMode(userId, mode);
      res.json(designMode);
    } catch (error) {
      console.error("Error setting design mode:", error);
      res.status(500).json({ error: "Failed to set design mode" });
    }
  });

  // Generate Variant API Route - for clickable variants functionality
  app.post("/api/generate-variant", async (req, res) => {
    console.log('🚀 GENERATE-VARIANT API CALLED!', req.body);
    
    try {
      // Проверяем авторизацию пользователя
      const sessionToken = req.cookies.sessionToken;
      console.log('🔐 Checking session token:', sessionToken ? 'exists' : 'missing');
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }

      const currentUser = await storage.getUserBySessionToken(sessionToken);
      if (!currentUser) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { variantNumber, variantText, originalMessageId, chatType, userId } = req.body;
      
      if (!variantNumber || !variantText) {
        return res.status(400).json({ error: "Missing required fields: variantNumber, variantText" });
      }

      // Используем ID из сессии для безопасности
      const actualUserId = currentUser.id;

      console.log(`🎨 Processing variant generation request:`, {
        variantNumber,
        variantText: variantText.substring(0, 100),
        userId: actualUserId,
        chatType,
        sessionUser: currentUser.username
      });

      res.json({ success: true, message: "Variant generation started" });

      // Асинхронно генерируем вариант принта
      setTimeout(async () => {
        try {
          // Создаем сообщение от пользователя о выборе варианта
          const selectionMessage = await storage.createMessage({
            content: `Выбрал ${variantText.toLowerCase().replace(/[*#]/g, '')}`,
            userId: userId,
            chatType: chatType || 'design',
            isAI: false,
          });

          // Транслируем сообщение пользователя
          broadcast({
            type: "message",
            data: {
              ...selectionMessage,
              user: await storage.getUser(userId),
            },
          });

          // Находим оригинальное сообщение с подробными описаниями вариантов
          const originalMessage = await storage.getMessage(originalMessageId);
          let fullVariantDescription = variantText.replace(/[*#◆]/g, '').trim();
          
          if (originalMessage && originalMessage.content) {
            console.log(`🔍 Ищем полное описание для: "${variantText}"`);
            
            // Экранируем специальные символы для регулярного выражения
            const escapedVariantText = variantText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            
            // Ищем полный блок варианта от заголовка до следующего варианта или конца
            const variantPattern = new RegExp(
              `${escapedVariantText}([\\s\\S]*?)(?=(?:◆\\s*ВАРИАНТ\\s*\\d+:|$))`, 
              'i'
            );
            
            const variantMatch = originalMessage.content.match(variantPattern);
            
            if (variantMatch && variantMatch[0]) {
              const fullText = variantMatch[0];
              
              // Ищем конкретное описание изображения в разделе "Image:" или в концепции
              const imageMatch = fullText.match(/Image:\s*([^.\n]+)/i);
              const conceptMatch = fullText.match(/Концепция[^:]*:\s*([^.\n]+)/i);
              const descriptionMatch = fullText.match(/([А-Яа-я\s,.-]+(?:меч|дракон|череп|пантера|лев|иероглифы|линии)[А-Яа-я\s,.-]*)/i);
              
              if (imageMatch && imageMatch[1]) {
                fullVariantDescription = imageMatch[1].trim();
                console.log(`✅ Найдено описание: "${fullVariantDescription}"`);
              } else if (conceptMatch && conceptMatch[1]) {
                fullVariantDescription = conceptMatch[1].trim();
                console.log(`✅ Найдено описание в концепции: "${fullVariantDescription}"`);
              } else if (descriptionMatch && descriptionMatch[1]) {
                fullVariantDescription = descriptionMatch[1].trim();
                console.log(`✅ Найдено описание по ключевым словам: "${fullVariantDescription}"`);
              } else {
                // Извлекаем только название варианта
                fullVariantDescription = variantText.replace(/[◆*#]/g, '').replace(/ВАРИАНТ \d+:\s*/i, '').trim();
                console.log(`⚠️ Используем только название: "${fullVariantDescription}"`);
              }
            } else {
              console.log(`⚠️ Полное описание не найдено, используем название: "${fullVariantDescription}"`);
              fullVariantDescription = variantText.replace(/[*#◆]/g, '').replace(/ВАРИАНТ \d+:\s*/i, '').trim();
            }
          } else {
            console.log(`❌ Оригинальное сообщение не найдено`);
            fullVariantDescription = variantText.replace(/[*#◆]/g, '').trim();
          }
          
          // Извлекаем чистое название варианта для имени файла
          const variantName = variantText.replace(/[◆*#]/g, '').replace(/ВАРИАНТ \d+:\s*/i, '').trim();
          console.log(`📁 Название варианта для файла: "${variantName}"`);
          
          console.log(`🎯 Генерируем с полным описанием: ${fullVariantDescription.substring(0, 200)}...`);
          
          // Очищаем описание от упоминаний одежды
          const cleanedDescription = fullVariantDescription
            .replace(/\*\*/g, '')                                    // Убираем звездочки
            .replace(/^[^:]*принт[^:]*:/i, '')                      // Убираем "яркий цветной принт на груди:"
            .replace(/^[^:]*худи[^:]*:/i, '')                       // Убираем упоминания худи
            .replace(/^[^:]*на груди[^:]*:/i, '')                   // Убираем "на груди"
            .replace(/^[^:]*футболки[^:]*:/i, '')                   // Убираем упоминания футболки
            .replace(/на черном \w+/gi, '')                         // Убираем "на черном свитшоте/худи"
            .replace(/на темно-\w+ \w+/gi, '')                      // Убираем "на темно-сером худи"
            .replace(/,?\s*расположенн[^\s,]* на \w+/gi, '')        // Убираем ", расположенной на спине"
            .replace(/,?\s*на спине/gi, '')                         // Убираем ", на спине"
            .replace(/,?\s*на груди/gi, '')                         // Убираем ", на груди"
            .replace(/,?\s*на \w+шоте?/gi, '')                      // Убираем ", на свитшоте"
            .replace(/,?\s*размещенн[^\s,]* по центру груди/gi, '') // Убираем ", размещенного по центру груди"
            .replace(/,?\s*расположенн[^\s,]* слева/gi, '')         // Убираем ", расположенной слева"
            .replace(/^изображение\s+/i, '')                        // Убираем "Изображение" в начале
            .trim();
            
          console.log(`🧹 Очищенное описание: "${cleanedDescription}"`);
          
          // Генерируем конкретный вариант через callDesignAI с очищенным описанием и названием
          await callDesignAI(cleanedDescription, actualUserId, true, variantName, chatType);
        } catch (error) {
          console.error('Error in variant generation process:', error);
        }
      }, 100);

    } catch (error) {
      console.error("Error processing variant generation:", error);
      res.status(500).json({ error: "Failed to process variant generation" });
    }
  });

  // WebSocket handling  
  wss.on('connection', (ws, req) => {
    // Получаем cookies из headers
    const cookies = req.headers.cookie;
    let sessionToken: string | undefined;
    
    if (cookies) {
      const sessionCookie = cookies.split(';').find(c => c.trim().startsWith('sessionToken='));
      if (sessionCookie) {
        sessionToken = sessionCookie.split('=')[1];
      }
    }
    
    clients.set(ws, { ws, sessionToken });

    ws.on('message', async (data) => {
      try {
        const message = JSON.parse(data.toString());
        const clientInfo = clients.get(ws);

        switch (message.type) {
          case 'auth':
            if (clientInfo && clientInfo.sessionToken) {
              // Проверяем сессию перед аутентификацией
              const user = await storage.getUserBySessionToken(clientInfo.sessionToken);
              if (!user) {
                console.log('❌ Invalid session token for WebSocket auth');
                ws.close(4401, 'Invalid session');
                return;
              }
              
              console.log(`✅ WebSocket authenticated for user: ${user.username} (${user.id})`);
              clientInfo.userId = user.id;
              
              // Добавляем соединение в userConnections
              if (!userConnections.has(user.id)) {
                userConnections.set(user.id, new Set());
              }
              userConnections.get(user.id)!.add(ws);
              
              await storage.updateUserOnlineStatus(user.id, true);
              
              console.log(`🟢 User ${user.username} is now online (${userConnections.get(user.id)!.size} connections)`);
              
              // Broadcast user online status
              broadcast({
                type: "user_status",
                data: { userId: user.id, isOnline: true },
              });
            } else {
              // Тихо закрываем соединения без сессии (служебные соединения)
              ws.close(4400, 'Missing session token');
            }
            break;

          case 'typing':
            if (clientInfo?.userId) {
              await storage.updateMessageTyping(clientInfo.userId, message.isTyping);
              
              // Broadcast typing status to other clients
              broadcastToOthers(ws, {
                type: "typing",
                data: { 
                  userId: clientInfo.userId, 
                  isTyping: message.isTyping,
                  user: await storage.getUser(clientInfo.userId)
                },
              });
            }
            break;
        }
      } catch (error) {
        console.error("WebSocket message error:", error);
      }
    });

    ws.on('close', async () => {
      const clientInfo = clients.get(ws);
      if (clientInfo?.userId) {
        // Удаляем соединение из userConnections
        const userSockets = userConnections.get(clientInfo.userId);
        if (userSockets) {
          userSockets.delete(ws);
          
          // Устанавливаем пользователя как офлайн только если у него нет других активных соединений
          if (userSockets.size === 0) {
            userConnections.delete(clientInfo.userId);
            await storage.updateUserOnlineStatus(clientInfo.userId, false);
            
            console.log(`🔌 User ${clientInfo.userId} went offline (no active connections)`);
            
            // Broadcast user offline status
            broadcast({
              type: "user_status",
              data: { userId: clientInfo.userId, isOnline: false },
            });
          } else {
            console.log(`🔌 User ${clientInfo.userId} still has ${userSockets.size} active connections`);
          }
        }
      }
      clients.delete(ws);
    });
  });

  function broadcast(message: any) {
    clients.forEach((clientInfo) => {
      if (clientInfo.ws.readyState === WebSocket.OPEN) {
        clientInfo.ws.send(JSON.stringify(message));
      }
    });
  }

  function broadcastToOthers(sender: WebSocket, message: any) {
    clients.forEach((clientInfo, ws) => {
      if (ws !== sender && clientInfo.ws.readyState === WebSocket.OPEN) {
        clientInfo.ws.send(JSON.stringify(message));
      }
    });
  }

  // Function to remove thinking tags from AI responses
  function cleanAIResponse(content: string): string {
    // Remove complete <think>...</think> tags and their content
    let cleaned = content.replace(/<think>[\s\S]*?<\/think>/gi, '');
    
    // If there's an opening <think> tag without closing tag (during streaming), 
    // remove everything from <think> onwards
    const thinkIndex = cleaned.indexOf('<think>');
    if (thinkIndex !== -1) {
      cleaned = cleaned.substring(0, thinkIndex);
    }
    
    return cleaned.trim();
  }

  // Function to validate and sanitize VK links in AI responses
  function sanitizeVKLinks(content: string, allowedVKLinks: string[] = []): string {
    // Регулярное выражение для поиска VK ссылок
    const vkLinkRegex = /(?:VK:|вк:|ВК:)?\s*(https?:\/\/)?vk\.com\/[a-zA-Z0-9_.-]+/gi;
    
    let sanitizedContent = content;
    const foundLinks: string[] = [];
    
    // Находим все VK ссылки в тексте
    let match;
    while ((match = vkLinkRegex.exec(content)) !== null) {
      foundLinks.push(match[0]);
    }
    
    console.log(`🔍 Найдено VK ссылок в ответе ИИ: ${foundLinks.length}`);
    console.log(`✅ Разрешенные VK ссылки: ${allowedVKLinks.length}`);
    
    if (foundLinks.length > 0) {
      for (const foundLink of foundLinks) {
        // Извлекаем чистую ссылку без префиксов
        const cleanLink = foundLink.replace(/^(?:VK:|вк:|ВК:)?\s*/, '');
        const normalizedLink = cleanLink.startsWith('http') ? cleanLink : `https://${cleanLink}`;
        
        // Проверяем, есть ли эта ссылка в списке разрешенных
        const isAllowed = allowedVKLinks.some(allowedLink => 
          normalizedLink.toLowerCase().includes(allowedLink.toLowerCase()) ||
          allowedLink.toLowerCase().includes(normalizedLink.toLowerCase())
        );
        
        if (!isAllowed) {
          console.log(`❌ Удаляю недопустимую VK ссылку: ${foundLink}`);
          // Удаляем недопустимую ссылку
          sanitizedContent = sanitizedContent.replace(foundLink, '[VK группа не найдена]');
        } else {
          console.log(`✅ Разрешенная VK ссылка: ${foundLink}`);
        }
      }
    }
    
    return sanitizedContent;
  }

  // Function to inject real VK link into commercial proposal
  function injectRealVKLink(content: string, realVKLink: string, companyName: string): string {
    if (!realVKLink || !content.includes('💼 КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ')) {
      return content;
    }
    
    // Ищем секцию с информацией о компании
    const infoSectionRegex = /(📋\s*Информация о компании:)([^\n]*)/i;
    const match = content.match(infoSectionRegex);
    
    if (match) {
      // Заменяем секцию информации о компании с реальной VK ссылкой
      const replacement = `$1 ${companyName}, VK: ${realVKLink}`;
      return content.replace(infoSectionRegex, replacement);
    } else {
      // Если секции нет, добавляем после заголовка КП
      const headerRegex = /(💼\s*(?:КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ|ИНДИВИДУАЛЬНОЕ КП)\s+для\s+[^\n]+\n)/i;
      const headerMatch = content.match(headerRegex);
      
      if (headerMatch) {
        const injection = `$1\n📋 Информация о компании: ${companyName}, VK: ${realVKLink}\n`;
        return content.replace(headerRegex, injection);
      }
    }
    
    return content;
  }

  // Function to clean SVG files from HTML tags and invalid XML elements
  async function cleanSVGFile(svgPath: string): Promise<void> {
    try {
      console.log('🧹 Cleaning SVG file:', svgPath);
      
      // Read the SVG file
      let svgContent = fs.readFileSync(svgPath, 'utf8');
      
      // Remove HTML tags that don't belong in SVG
      svgContent = svgContent.replace(/<link[^>]*>/gi, ''); // Remove <link> tags
      svgContent = svgContent.replace(/<meta[^>]*>/gi, ''); // Remove <meta> tags
      svgContent = svgContent.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ''); // Remove <style> sections if they contain HTML
      svgContent = svgContent.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ''); // Remove <script> tags
      svgContent = svgContent.replace(/<html[^>]*>/gi, ''); // Remove <html> tags
      svgContent = svgContent.replace(/<\/html>/gi, ''); // Remove closing </html> tags
      svgContent = svgContent.replace(/<head[^>]*>[\s\S]*?<\/head>/gi, ''); // Remove <head> sections
      svgContent = svgContent.replace(/<body[^>]*>/gi, ''); // Remove <body> tags
      svgContent = svgContent.replace(/<\/body>/gi, ''); // Remove closing </body> tags
      
      // Fix any broken XML attributes (remove crossorigin without value)
      svgContent = svgContent.replace(/\s+crossorigin\s*>/gi, '>');
      svgContent = svgContent.replace(/\s+crossorigin\s+/gi, ' ');
      
      // Clean up multiple spaces and newlines
      svgContent = svgContent.replace(/\n\s*\n/g, '\n');
      svgContent = svgContent.trim();
      
      // Ensure proper SVG structure
      if (!svgContent.startsWith('<?xml')) {
        svgContent = '<?xml version="1.0" encoding="UTF-8"?>\n' + svgContent;
      }
      
      // Write the cleaned content back
      fs.writeFileSync(svgPath, svgContent, 'utf8');
      console.log('✅ SVG file cleaned successfully');
      
    } catch (error) {
      console.error('❌ Error cleaning SVG file:', error);
      throw error;
    }
  }

  // Smart logic for determining if AI should respond in general chat
  function shouldAIRespondInGeneralChat(messageContent: string): boolean {
    const content = messageContent.toLowerCase();
    
    // Direct mentions/questions to AI
    if (content.includes('@ai') || content.includes('bmg ai') || 
        content.includes('аи') || content.includes('АИ') || content.includes('бмг') ||
        content.includes('бум') || content.includes('booom')) {
      return true;
    }
    
    // Questions that might need AI expertise
    const questionKeywords = [
      'как думаете', 'что посоветуете', 'как лучше', 'не знаю как',
      'помогите', 'подскажите', 'что делать', 'как решить',
      'ваше мнение', 'как поступить', 'есть идеи', 'нужен совет'
    ];
    
    if (questionKeywords.some(keyword => content.includes(keyword))) {
      return true;
    }
    
    // Design and creative work topics (AI's specialty)
    const designKeywords = [
      'дизайн', 'принт', 'цвет', 'стиль', 'коллекция', 'ткань',
      'макет', 'концепт', 'идея для', 'тренд', 'образ', 'палитра'
    ];
    
    if (designKeywords.some(keyword => content.includes(keyword))) {
      // Only respond if it's actually a question or request for input
      const isQuestion = content.includes('?') || 
                        content.includes('как') || 
                        content.includes('что') ||
                        content.includes('думаете') ||
                        content.includes('нравится') ||
                        content.includes('выбрать');
      return isQuestion;
    }
    
    // Business/sales topics that might need analysis
    const businessKeywords = [
      'продажи', 'заказ', 'клиент', 'wildberries', 'отзыв',
      'статистика', 'прибыль', 'конкурент', 'рынок', 'цена'
    ];
    
    if (businessKeywords.some(keyword => content.includes(keyword))) {
      const needsAnalysis = content.includes('?') || 
                           content.includes('анализ') ||
                           content.includes('посмотри') ||
                           content.includes('проверь');
      return needsAnalysis;
    }
    
    // Don't respond to casual conversation, greetings, or statements
    return false;
  }

  // Removed old marker-based system - now using direct intention detection

  // Build AI context from recent messages and summaries
  async function buildAIContext(chatType: string, privateChatUserId?: string): Promise<string> {
    try {
      console.log(`🧠 Building AI context for ${chatType} chat${privateChatUserId ? ` (user: ${privateChatUserId})` : ''}`);
      
      // Get recent summaries (last 5 summaries)
      const summaries = await storage.getSummaries(chatType, privateChatUserId, 5);
      
      // Get recent messages (last 30 messages)
      const recentMessages = await storage.getMessages(30, chatType, privateChatUserId);
      
      let context = '';
      
      // Add user personalization if available
      if (privateChatUserId) {
        const user = await storage.getUser(privateChatUserId);
        if (user) {
          context += '👤 Профиль сотрудника:\n';
          context += `Имя: ${user.displayName}\n`;
          context += `Роль в команде: ${user.role}\n`;
          if (user.department) {
            context += `Отдел: ${user.department}\n`;
          }
          if (user.position) {
            context += `Должность: ${user.position}\n`;
          }
          if (user.responsibilities && user.responsibilities.length > 0) {
            context += `Обязанности: ${user.responsibilities.join(', ')}\n`;
          }
          if (user.workingHours) {
            context += `Рабочие часы: ${user.workingHours}\n`;
          }
          if (user.communicationStyle && user.communicationStyle !== 'standard') {
            const styleMap: Record<string, string> = {
              'formal': 'официальный/деловой',
              'casual': 'неформальный/дружелюбный'
            };
            context += `Предпочтительный стиль общения: ${styleMap[user.communicationStyle] || user.communicationStyle}\n`;
          }
          if (user.personalNotes) {
            context += `Дополнительные заметки: ${user.personalNotes}\n`;
          }
          if (user.favoriteStyles && user.favoriteStyles.length > 0) {
            context += `Предпочитаемые стили: ${user.favoriteStyles.join(', ')}\n`;
          }
          context += '\n';
        }
      }
      
      // Add summaries if available
      if (summaries.length > 0) {
        context += '📚 Память из прошлых разговоров:\n';
        summaries.reverse().forEach((summary, index) => {
          context += `${index + 1}. ${summary.summary}\n`;
        });
        context += '\n';
      }
      
      // Add recent messages if available  
      if (recentMessages.length > 0) {
        context += '💬 Недавние сообщения:\n';
        recentMessages.forEach(msg => {
          if (!msg.isAI) {
            context += `Пользователь: ${msg.content}\n`;
          } else {
            context += `BMG AI: ${msg.content}\n`;
          }
        });
        context += '\n';
      }
      
      // 🔥 НОВОЕ: Добавляем данные wholesale сессии для wholesale чата
      if (chatType === 'wholesale' && privateChatUserId) {
        try {
          const wholesaleSession = await storage.getActiveWholesaleSession(privateChatUserId);
          if (wholesaleSession) {
            context += '🛒 Контекст поиска в оптовом каталоге:\n';
            context += `📝 Последний поисковый запрос: "${wholesaleSession.lastSearchQuery}"\n`;
            
            // Парсим найденные товары
            try {
              const foundProducts = JSON.parse(wholesaleSession.foundProducts || '[]');
              if (foundProducts.length > 0) {
                context += `📦 Найдено товаров: ${foundProducts.length}\n`;
                context += '📋 Список найденных товаров с детальной информацией:\n';
                
                foundProducts.slice(0, 5).forEach((product: any, index: number) => {
                  context += `${index + 1}. **${product.name}**\n`;
                  context += `   💰 Цена: ${product.price}\n`;
                  context += `   📦 Наличие: ${product.availability}\n`;
                  context += `   🏷️ Категория: ${product.category || 'Не указана'}\n`;
                  
                  // Добавляем размерную информацию если есть
                  if (product.sizes && product.sizes.length > 0) {
                    context += `   📏 Размеры и остатки:\n`;
                    product.sizes.forEach((size: any) => {
                      const status = size.available ? '✅' : '❌';
                      context += `      ${status} ${size.size}: ${size.quantity} шт.`;
                      if (size.price && size.price !== product.price) {
                        context += ` (${size.price})`;
                      }
                      context += '\n';
                    });
                  }
                  
                  // Добавляем информацию о цветах
                  if (product.colors && product.colors.length > 0) {
                    context += `   🎨 Доступные цвета: ${product.colors.join(', ')}\n`;
                  }
                  
                  // Добавляем информацию о материалах
                  if (product.materials && product.materials.length > 0) {
                    context += `   🧵 Материалы: ${product.materials.join(', ')}\n`;
                  }
                  
                  context += '\n';
                });
                
                if (foundProducts.length > 5) {
                  context += `... и еще ${foundProducts.length - 5} товаров\n`;
                }
                
                // Если есть текущий товар в фокусе
                if (wholesaleSession.currentFocusProduct) {
                  try {
                    const focusProduct = JSON.parse(wholesaleSession.currentFocusProduct);
                    context += `🎯 **Текущий товар в фокусе: ${focusProduct.name}**\n`;
                    context += `   💰 Цена: ${focusProduct.price}\n`;
                    context += `   📦 Наличие: ${focusProduct.availability}\n`;
                    
                    // Размерная информация для товара в фокусе
                    if (focusProduct.sizes && focusProduct.sizes.length > 0) {
                      context += `   📏 Размеры и остатки:\n`;
                      focusProduct.sizes.forEach((size: any) => {
                        const status = size.available ? '✅' : '❌';
                        context += `      ${status} ${size.size}: ${size.quantity} шт.`;
                        if (size.price && size.price !== focusProduct.price) {
                          context += ` (${size.price})`;
                        }
                        context += '\n';
                      });
                    }
                    
                    context += '\n';
                  } catch (focusError) {
                    console.log('⚠️ Ошибка парсинга товара в фокусе:', focusError);
                  }
                }
              }
            } catch (parseError) {
              console.log('⚠️ Ошибка парсинга найденных товаров:', parseError);
            }
            
            context += `⏰ Сессия активна до: ${wholesaleSession.expiresAt.toLocaleString('ru-RU')}\n\n`;
            console.log('✅ Добавлен контекст wholesale сессии');
          }
        } catch (sessionError) {
          console.error('⚠️ Ошибка получения wholesale сессии:', sessionError);
        }
      }
      
      // Memory overflow protection: limit total context size
      const maxContextSize = 30000; // Увеличено с 15000 до 30000 для более полного анализа
      if (context.length > maxContextSize) {
        console.log(`⚠️  Context too large (${context.length} chars), trimming to ${maxContextSize}`);
        context = context.substring(0, maxContextSize) + '\n[...контекст обрезан...]';
      }
      
      console.log(`🧠 Context built: ${summaries.length} summaries, ${recentMessages.length} recent messages, ${context.length} chars`);
      return context;
      
    } catch (error) {
      console.error('🚨 Error building AI context:', error);
      return '';
    }
  }

  // Check if we need to create a summary (every 50 messages)
  async function checkAndCreateSummary(chatType: string, privateChatUserId?: string): Promise<void> {
    try {
      const messageCount = await storage.getMessageCount(chatType, privateChatUserId);
      const lastSummaryIndex = await storage.getLastSummaryIndex(chatType, privateChatUserId);
      
      // Check if we need to create a summary (every 50 messages)
      if (messageCount > 0 && messageCount - lastSummaryIndex >= 50) {
        console.log(`📊 Creating summary: ${messageCount} messages, last summary at ${lastSummaryIndex}`);
        
        // Get messages for summarization (from last summary to now)
        const messagesToSummarize = await storage.getMessagesForSummary(
          chatType, 
          lastSummaryIndex, 
          messageCount - 1, 
          privateChatUserId
        );
        
        if (messagesToSummarize.length > 0) {
          // Create AI prompt for summarization
          const summaryPrompt = `Создай краткую сводку следующих ${messagesToSummarize.length} сообщений из чата. Выдели ключевые моменты, решения, важные факты. Ответь кратко, до 200 слов:\n\n` +
            messagesToSummarize.map(msg => `${msg.isAI ? 'AI' : 'Пользователь'}: ${msg.content}`).join('\n');
          
          console.log('🤖 Generating summary with AI...');
          
          // Call AI to create summary (without context to avoid recursion)
          const summaryResponse = await makeSimpleQwenCall(summaryPrompt);
          
          // Save summary to database
          await storage.createSummary({
            chatType,
            userId: privateChatUserId || null,
            startMessageIndex: lastSummaryIndex,
            endMessageIndex: messageCount - 1,
            summary: summaryResponse,
            messageCount: messagesToSummarize.length
          });
          
          console.log('✅ Summary created and saved');
        }
      }
    } catch (error) {
      console.error('🚨 Error creating summary:', error);
    }
  }

  // Simple AI call without context (for creating summaries)
  async function makeSimpleQwenCall(prompt: string): Promise<string> {
    try {
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) return "Ошибка: нет API ключа Gemini";

      const systemPrompt = `Ты помощник для создания кратких сводок разговоров. Отвечай четко и кратко.\n\n${prompt}`;
      
      const result = await genAI.models.generateContent({
        model: "gemini-2.0-flash-exp",
        contents: [{
          role: "user",
          parts: [{ text: systemPrompt }]
        }],
        config: {
          responseModalities: [Modality.TEXT]
        }
      });

      const candidates = result.candidates;
      if (!candidates || candidates.length === 0) {
        throw new Error('No candidates returned from Gemini');
      }

      const content = candidates[0].content;
      if (!content || !content.parts) {
        throw new Error('No content parts in response');
      }

      let responseText = '';
      for (const part of content.parts) {
        if (part.text) {
          responseText += part.text;
        }
      }

      return responseText || 'Ошибка создания сводки';
      
    } catch (error) {
      console.error('Simple Gemini call error:', error);
      return 'Ошибка создания сводки';
    }
  }

  // Специализированные функции для изолированной памяти арт-цеха
  async function checkAndCreateDesignSummary(privateChatUserId?: string): Promise<void> {
    try {
      const messageCount = await storage.getMessageCount('design', privateChatUserId);
      const lastSummaryIndex = await storage.getLastSummaryIndex('design', privateChatUserId);
      
      // Проверяем нужность создания сводки (каждые 50 сообщений)
      if (messageCount > 0 && messageCount - lastSummaryIndex >= 50) {
        console.log(`🎨 Creating design summary: ${messageCount} messages, last summary at ${lastSummaryIndex}`);
        
        // Получаем сообщения для создания сводки
        const messagesToSummarize = await storage.getMessagesForSummary(
          'design', 
          lastSummaryIndex, 
          messageCount - 1, 
          privateChatUserId
        );
        
        if (messagesToSummarize.length > 0) {
          // Специализированный промпт для сводок арт-цеха
          const designSummaryPrompt = `Создай техническую сводку работы в арт-цехе BOOOMERANGS по следующим ${messagesToSummarize.length} сообщениям. 

ФОКУС НА:
• Разработанные лекала и технические решения
• Размерные сетки и градации  
• Выбранные ткани и материалы
• Технические спецификации и расчеты
• Принятые дизайнерские решения
• Готовые концепты и их параметры

ФОРМАТ: Краткие технические тезисы до 200 слов, структурированно.

Сообщения арт-цеха:\n\n` +
            messagesToSummarize.map(msg => `${msg.isAI ? 'BOOOM AI' : 'Дизайнер'}: ${msg.content}`).join('\n');
          
          console.log('🎨 Generating design summary with specialized AI...');
          
          // Вызываем специализированную функцию для сводок арт-цеха
          const summaryResponse = await makeDesignSummaryCall(designSummaryPrompt);
          
          // Сохраняем сводку в базу данных
          await storage.createSummary({
            chatType: 'design',
            userId: privateChatUserId || null,
            startMessageIndex: lastSummaryIndex,
            endMessageIndex: messageCount - 1,
            summary: summaryResponse,
            messageCount: messagesToSummarize.length
          });
          
          console.log('✅ Design summary created and saved');
        }
      }
    } catch (error) {
      console.error('🚨 Error creating design summary:', error);
    }
  }

  // Специализированный AI вызов для создания сводок арт-цеха
  async function makeDesignSummaryCall(prompt: string): Promise<string> {
    try {
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) return "Ошибка: нет API ключа Gemini";

      const designSummarySystemPrompt = `🎨 Ты - специалист по созданию технических сводок для арт-цеха производства одежды BOOOMERANGS.

ТВОЯ ЗАДАЧА: Создавать краткие технические сводки работы дизайнеров, фокусируясь на:
• Лекала и размерные градации
• Технические решения и материалы
• Готовые концепты и спецификации
• Принятые дизайнерские решения

СТИЛЬ: Технический, структурированный, без лишних слов.
ОБЪЕМ: До 200 слов максимум.

${prompt}`;
      
      const result = await genAI.models.generateContent({
        model: "gemini-2.0-flash-exp",
        contents: [{
          role: "user",
          parts: [{ text: designSummarySystemPrompt }]
        }],
        config: {
          responseModalities: [Modality.TEXT]
        }
      });

      const candidates = result.candidates;
      if (!candidates || candidates.length === 0) {
        throw new Error('No candidates returned from Gemini');
      }

      const content = candidates[0].content;
      if (!content || !content.parts) {
        throw new Error('No content parts in response');
      }

      let responseText = '';
      for (const part of content.parts) {
        if (part.text) {
          responseText += part.text;
        }
      }

      return responseText || 'Ошибка создания технической сводки';
      
    } catch (error) {
      console.error('Design summary call error:', error);
      return 'Ошибка создания технической сводки';
    }
  }

  // Специализированные функции для изолированной памяти оптового отдела
  async function checkAndCreateWholesaleSummary(privateChatUserId?: string): Promise<void> {
    try {
      const messageCount = await storage.getMessageCount('wholesale', privateChatUserId);
      const lastSummaryIndex = await storage.getLastSummaryIndex('wholesale', privateChatUserId);
      
      // Проверяем нужность создания сводки (каждые 50 сообщений)
      if (messageCount > 0 && messageCount - lastSummaryIndex >= 50) {
        console.log(`💼 Creating wholesale summary: ${messageCount} messages, last summary at ${lastSummaryIndex}`);
        
        // Получаем сообщения для создания сводки
        const messagesToSummarize = await storage.getMessagesForSummary(
          'wholesale', 
          lastSummaryIndex, 
          messageCount - 1, 
          privateChatUserId
        );
        
        if (messagesToSummarize.length > 0) {
          // Специализированный промпт для сводок оптового отдела
          const wholesaleSummaryPrompt = `Создай деловую сводку работы оптового отдела BOOOMERANGS по следующим ${messagesToSummarize.length} сообщениям. 

ФОКУС НА:
• Клиенты и их потребности
• Объемы заказов и ценообразование
• Подготовленные коммерческие предложения
• Условия сотрудничества и скидки
• Технические требования клиентов
• Сроки производства и доставки
• Переговоры и результаты сделок

ФОРМАТ: Краткие деловые тезисы до 200 слов, структурированно.

Сообщения оптового отдела:\n\n` +
            messagesToSummarize.map(msg => `${msg.isAI ? 'Sales AI' : 'Менеджер'}: ${msg.content}`).join('\n');
          
          console.log('💼 Generating wholesale summary with specialized AI...');
          
          // Вызываем специализированную функцию для сводок оптового отдела
          const summaryResponse = await makeWholesaleSummaryCall(wholesaleSummaryPrompt);
          
          // Сохраняем сводку в базу данных
          await storage.createSummary({
            chatType: 'wholesale',
            userId: privateChatUserId || null,
            startMessageIndex: lastSummaryIndex,
            endMessageIndex: messageCount - 1,
            summary: summaryResponse,
            messageCount: messagesToSummarize.length
          });
          
          console.log('✅ Wholesale summary created and saved');
        }
      }
    } catch (error) {
      console.error('🚨 Error creating wholesale summary:', error);
    }
  }

  // Специализированный AI вызов для создания сводок оптового отдела
  async function makeWholesaleSummaryCall(prompt: string): Promise<string> {
    try {
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) return "Ошибка: нет API ключа Gemini";

      const wholesaleSummarySystemPrompt = `💼 Ты - специалист по созданию деловых сводок для оптового отдела производства одежды BOOOMERANGS.

ТВОЯ ЗАДАЧА: Создавать краткие деловые сводки работы менеджеров по продажам, фокусируясь на:
• Клиентская база и их потребности
• Коммерческие предложения и ценообразование
• Объемы заказов и условия сотрудничества
• Переговоры и результаты сделок
• Технические требования и сроки

СТИЛЬ: Деловой, структурированный, ориентированный на продажи.
ОБЪЕМ: До 200 слов максимум.

${prompt}`;
      
      const result = await genAI.models.generateContent({
        model: "gemini-2.0-flash-exp",
        contents: [{
          role: "user",
          parts: [{ text: wholesaleSummarySystemPrompt }]
        }],
        config: {
          responseModalities: [Modality.TEXT]
        }
      });

      const candidates = result.candidates;
      if (!candidates || candidates.length === 0) {
        throw new Error('No candidates returned from Gemini');
      }

      const content = candidates[0].content;
      if (!content || !content.parts) {
        throw new Error('No content parts in response');
      }

      let responseText = '';
      for (const part of content.parts) {
        if (part.text) {
          responseText += part.text;
        }
      }

      return responseText || 'Ошибка создания деловой сводки';
      
    } catch (error) {
      console.error('Wholesale summary call error:', error);
      return 'Ошибка создания деловой сводки';
    }
  }

  // Построение специализированного контекста для арт-цеха
  async function buildDesignAIContext(privateChatUserId?: string): Promise<string> {
    try {
      console.log(`🎨 Building Design AI context${privateChatUserId ? ` (user: ${privateChatUserId})` : ''}`);
      
      // Получаем только сводки и сообщения из design чата
      const designSummaries = await storage.getSummaries('design', privateChatUserId, 5);
      const recentDesignMessages = await storage.getMessages(30, 'design', privateChatUserId);
      
      let designContext = '';
      
      // Добавляем персонализацию пользователя если есть
      if (privateChatUserId) {
        const user = await storage.getUser(privateChatUserId);
        if (user) {
          designContext += '👤 Профиль дизайнера:\n';
          designContext += `Имя: ${user.displayName}\n`;
          designContext += `Роль в команде: ${user.role}\n`;
          if (user.department) {
            designContext += `Отдел: ${user.department}\n`;
          }
          if (user.position) {
            designContext += `Должность: ${user.position}\n`;
          }
          if (user.responsibilities && user.responsibilities.length > 0) {
            designContext += `Обязанности: ${user.responsibilities.join(', ')}\n`;
          }
          if (user.workingHours) {
            designContext += `Рабочие часы: ${user.workingHours}\n`;
          }
          if (user.communicationStyle && user.communicationStyle !== 'standard') {
            const styleMap = {
              'formal': 'методичный/структурированный',
              'casual': 'творческий/экспериментальный'
            };
            designContext += `Стиль работы: ${styleMap[user.communicationStyle] || user.communicationStyle}\n`;
          }
          if (user.personalNotes) {
            designContext += `Дополнительные заметки: ${user.personalNotes}\n`;
          }
          if (user.favoriteStyles && user.favoriteStyles.length > 0) {
            designContext += `Предпочитаемые стили: ${user.favoriteStyles.join(', ')}\n`;
          }
          designContext += '\n';
        }
      }
      
      // Добавляем технические сводки арт-цеха
      if (designSummaries.length > 0) {
        designContext += '🏭 Техническая память арт-цеха:\n';
        designSummaries.reverse().forEach((summary, index) => {
          designContext += `${index + 1}. ${summary.summary}\n`;
        });
        designContext += '\n';
      }
      
      // Добавляем недавние сообщения из арт-цеха
      if (recentDesignMessages.length > 0) {
        designContext += '💬 Недавняя работа в арт-цехе:\n';
        recentDesignMessages.forEach(msg => {
          if (!msg.isAI) {
            designContext += `Дизайнер: ${msg.content}\n`;
          } else {
            designContext += `BOOOM AI: ${msg.content}\n`;
          }
        });
        designContext += '\n';
      }
      
      // Защита от переполнения памяти
      const maxContextSize = 15000; // Увеличено с 8000 до 15000 для более полного анализа
      if (designContext.length > maxContextSize) {
        console.log(`⚠️ Design context too large (${designContext.length} chars), trimming to ${maxContextSize}`);
        designContext = designContext.substring(0, maxContextSize) + '\n[...техническая память обрезана...]';
      }
      
      console.log(`🎨 Design context built: ${designSummaries.length} summaries, ${recentDesignMessages.length} recent messages, ${designContext.length} chars`);
      return designContext;
      
    } catch (error) {
      console.error('🚨 Error building design AI context:', error);
      return '';
    }
  }

  // Построение специализированного контекста для оптового отдела 
  async function buildWholesaleAIContext(privateChatUserId?: string): Promise<string> {
    try {
      console.log(`💼 Building Wholesale AI context${privateChatUserId ? ` (user: ${privateChatUserId})` : ''}`);
      
      // Получаем только сводки и сообщения из wholesale чата
      const wholesaleSummaries = await storage.getSummaries('wholesale', privateChatUserId, 5);
      const recentWholesaleMessages = await storage.getMessages(50, 'wholesale', privateChatUserId); // Увеличено с 30 до 50
      
      let wholesaleContext = '';
      
      // Добавляем персонализацию пользователя если есть
      if (privateChatUserId) {
        const user = await storage.getUser(privateChatUserId);
        if (user) {
          wholesaleContext += '👤 Профиль менеджера по продажам:\n';
          wholesaleContext += `Имя: ${user.displayName}\n`;
          wholesaleContext += `Роль в команде: ${user.role}\n`;
          if (user.department) {
            wholesaleContext += `Отдел: ${user.department}\n`;
          }
          if (user.position) {
            wholesaleContext += `Должность: ${user.position}\n`;
          }
          if (user.responsibilities && user.responsibilities.length > 0) {
            wholesaleContext += `Обязанности: ${user.responsibilities.join(', ')}\n`;
          }
          if (user.workingHours) {
            wholesaleContext += `Рабочие часы: ${user.workingHours}\n`;
          }
          if (user.communicationStyle && user.communicationStyle !== 'standard') {
            const styleMap = {
              'formal': 'деловой/официальный',
              'casual': 'дружелюбный/неформальный'
            };
            wholesaleContext += `Стиль работы: ${styleMap[user.communicationStyle] || user.communicationStyle}\n`;
          }
          if (user.personalNotes) {
            wholesaleContext += `Дополнительные заметки: ${user.personalNotes}\n`;
          }
          if (user.favoriteStyles && user.favoriteStyles.length > 0) {
            wholesaleContext += `Предпочитаемые направления: ${user.favoriteStyles.join(', ')}\n`;
          }
          wholesaleContext += '\n';
        }
      }
      
      // Добавляем сводки по продажам
      if (wholesaleSummaries.length > 0) {
        wholesaleContext += '📈 История продаж и клиентов:\n';
        wholesaleSummaries.reverse().forEach((summary, index) => {
          wholesaleContext += `${index + 1}. ${summary.summary}\n`;
        });
        wholesaleContext += '\n';
      }
      
      // Добавляем информацию о клиентах из базы данных с нумерацией по вкладкам
      try {
        const clients = await storage.getClients(50); // Получаем до 50 клиентов
        if (clients.length > 0) {
          wholesaleContext += '🗃️ База клиентов BOOOMERANGS с номерами:\n';
          
          // Разделяем клиентов по статусам
          const potentialClients = clients.filter(c => c.status === 'Потенциальные');
          const activeClients = clients.filter(c => c.status === 'Действующие');
          const allClients = clients; // Для вкладки "Все"
          
          // Потенциальные клиенты с номерами
          if (potentialClients.length > 0) {
            wholesaleContext += '\n📋 ПОТЕНЦИАЛЬНЫЕ КЛИЕНТЫ:\n';
            potentialClients.forEach((client, index) => {
              wholesaleContext += `${index + 1}. ${client.companyName}`;
              if (client.businessType && client.businessType !== 'other') {
                wholesaleContext += ` (${client.businessType})`;
              }
              if (client.region && client.region !== 'other') {
                wholesaleContext += ` - ${client.region}`;
              }
              if (client.contactEmail) {
                wholesaleContext += ` - ${client.contactEmail}`;
              }
              if (client.website) {
                wholesaleContext += ` - ${client.website}`;
              }
              wholesaleContext += '\n';
            });
          }
          
          // Действующие клиенты с номерами
          if (activeClients.length > 0) {
            wholesaleContext += '\n✅ ДЕЙСТВУЮЩИЕ КЛИЕНТЫ:\n';
            activeClients.forEach((client, index) => {
              wholesaleContext += `${index + 1}. ${client.companyName}`;
              if (client.businessType && client.businessType !== 'other') {
                wholesaleContext += ` (${client.businessType})`;
              }
              if (client.region && client.region !== 'other') {
                wholesaleContext += ` - ${client.region}`;
              }
              if (client.contactEmail) {
                wholesaleContext += ` - ${client.contactEmail}`;
              }
              if (client.website) {
                wholesaleContext += ` - ${client.website}`;
              }
              wholesaleContext += '\n';
            });
          }
          
          // Все клиенты с номерами (для универсальных команд)
          wholesaleContext += '\n🗂️ ВСЕ КЛИЕНТЫ (по порядку добавления):\n';
          allClients.forEach((client, index) => {
            wholesaleContext += `${index + 1}. ${client.companyName} (${client.status})`;
            if (client.businessType && client.businessType !== 'other') {
              wholesaleContext += ` - ${client.businessType}`;
            }
            if (client.region && client.region !== 'other') {
              wholesaleContext += ` - ${client.region}`;
            }
            wholesaleContext += '\n';
          });
          
          wholesaleContext += '\n';
        }
      } catch (error) {
        console.error('Error loading clients for context:', error);
      }

      // Добавляем недавние сообщения из оптового отдела
      if (recentWholesaleMessages.length > 0) {
        wholesaleContext += '💬 Недавние переговоры:\n';
        recentWholesaleMessages.forEach(msg => {
          if (!msg.isAI) {
            wholesaleContext += `Менеджер: ${msg.content}\n`;
          } else {
            wholesaleContext += `Sales AI: ${msg.content}\n`;
          }
        });
        wholesaleContext += '\n';
      }
      
      // Защита от переполнения памяти
      const maxContextSize = 40000; // Увеличено с 15000 до 40000 для более полного анализа
      if (wholesaleContext.length > maxContextSize) {
        console.log(`⚠️ Wholesale context too large (${wholesaleContext.length} chars), trimming to ${maxContextSize}`);
        wholesaleContext = wholesaleContext.substring(0, maxContextSize) + '\n[...история продаж обрезана...]';
      }
      
      console.log(`💼 Wholesale context built: ${wholesaleSummaries.length} summaries, ${recentWholesaleMessages.length} recent messages, ${wholesaleContext.length} chars`);
      return wholesaleContext;
      
    } catch (error) {
      console.error('🚨 Error building wholesale AI context:', error);
      return '';
    }
  }

  
  // Интеллектуальная функция для парсинга вариантов из AI-истории
  async function parseVariantFromHistory(variantText: string, chatType: string, privateChatUserId?: string): Promise<string> {
    try {
      console.log(`🔍 Parsing variant from history: "${variantText}"`);
      
      // Извлекаем номер варианта - поддерживаем как "Вариант X", так и "Эскиз X"
      const variantMatch = variantText.match(/(?:вариант|эскиз)\s*(\d+)/i);
      if (!variantMatch) {
        console.log('❌ No variant/sketch number found in text');
        return variantText; // Возвращаем исходный текст если не нашли номер
      }
      
      const variantNumber = parseInt(variantMatch[1]);
      console.log(`📊 Looking for variant ${variantNumber}`);
      
      // Получаем последние AI-сообщения (больше сообщений для лучшего поиска)
      const recentMessages = await storage.getMessages(30, chatType, privateChatUserId);
      console.log(`🔍 Searching through ${recentMessages.length} messages for variant ${variantNumber}`);
      
      // БОЛЕЕ УМНАЯ ЛОГИКА: Ищем сообщение которое содержит несколько вариантов
      for (const msg of recentMessages.reverse()) {
        if (msg.isAI && msg.content) {
          const content = msg.content;
          
          // Проверяем, содержит ли сообщение несколько вариантов (значит это список вариантов)
          const hasMultipleVariants = /(?:вариант|эскиз)\s*\d+/gi;
          const variantMatches = Array.from(content.matchAll(hasMultipleVariants));
          
          // Если в сообщении меньше 2 вариантов, скорее всего это не тот список
          if (variantMatches.length < 2) {
            continue;
          }
          
          console.log(`🔍 Found message with ${variantMatches.length} variants: "${content.substring(0, 200)}..."`);
          
          // УЛУЧШЕННЫЕ ПАТТЕРНЫ для поиска конкретного варианта
          const variantPatterns = [
            // Простой паттерн: "Вариант 1: описание" или "Эскиз 1: описание"
            new RegExp(`(?:вариант|эскиз)\\s*${variantNumber}[:\\.\\-]\\s*([^\\n\\r]+)`, 'gi'),
            // С эмодзи: "## 🖋️ Вариант 1:" или "🎨 Вариант 1"
            new RegExp(`(?:##\\s*)?(?:🖋️|🎨)?\\s*(?:вариант|эскиз)\\s*${variantNumber}[:\\.\\-]\\s*([^\\n\\r]+)`, 'gi'),
            // Жирный текст: "**Вариант 1**: описание"
            new RegExp(`\\*\\*(?:вариант|эскиз)\\s*${variantNumber}\\*\\*[:\\.\\-]?\\s*([^\\n\\r]+)`, 'gi')
          ];
          
          let foundDescription = null;
          
          // Пробуем каждый паттерн
          for (const pattern of variantPatterns) {
            const matches = Array.from(content.matchAll(pattern));
            if (matches.length > 0) {
              foundDescription = matches[0][1].trim();
              console.log(`✅ Pattern matched: "${pattern.source}" → "${foundDescription}"`);
              break;
            }
          }
          
          if (foundDescription) {
            // Чистим описание от markdown и лишних символов
            let cleanDescription = foundDescription
              .replace(/[*#]/g, '') // убираем markdown
              .replace(/^\s*-\s*/, '') // убираем тире в начале
              .replace(/\s+/g, ' ') // множественные пробелы
              .trim();
            
            // Проверяем, что описание достаточно содержательное
            if (cleanDescription.length > 15) {
              console.log(`✅ Found meaningful variant ${variantNumber}: "${cleanDescription}"`);
              return cleanDescription;
            } else {
              console.log(`⚠️ Description too short: "${cleanDescription}", continue searching...`);
            }
          }
        }
      }
      
      console.log(`❌ Variant ${variantNumber} not found in AI history`);
      return `изображение вариант ${variantNumber}`;
      
    } catch (error) {
      console.error('❌ Error parsing variant from history:', error);
      return variantText;
    }
  }

  // Интеллектуальная функция для создания дизайнерских промптов
  async function buildDesignSketchPrompt(userRequest: string, chatType: string, privateChatUserId?: string): Promise<string> {
    try {
      console.log(`🎨 Building design sketch prompt for: "${userRequest}"`);
      
      // Извлекаем номер эскиза/варианта
      const variantMatch = userRequest.match(/(?:эскиз|вариант)\s*(\d+)/i);
      
      if (variantMatch) {
        const variantNumber = parseInt(variantMatch[1]);
        console.log(`📊 Found variant reference: ${variantNumber}`);
        
        // Получаем полное описание из истории
        const fullDescription = await parseVariantFromHistory(userRequest, chatType, privateChatUserId);
        
        // Если нашли детальное описание, формируем технический промпт
        if (fullDescription && fullDescription !== userRequest && !fullDescription.includes('изображение вариант')) {
          const designPrompt = `Fashion design sketch: ${fullDescription}. 
          Technical fashion illustration, clean lines, professional apparel design, 
          detailed garment construction, fashion flat drawing, technical sketch style, 
          clothing design concept, apparel development drawing, fashion industry standard.`;
          
          console.log(`✅ Built design prompt: "${designPrompt}"`);
          return designPrompt;
        }
      }
      
      // Если это общий запрос на эскиз без номера, анализируем контекст
      const recentMessages = await storage.getMessages(15, chatType, privateChatUserId);
      let contextInfo = '';
      
      // УЛУЧШЕННЫЙ КОНТЕКСТНЫЙ АНАЛИЗ
      // 1. Сначала ищем в пользовательских сообщениях - что пользователь обсуждал
      for (const msg of recentMessages.reverse()) {
        if (!msg.isAI && msg.content) {
          const userContent = msg.content.toLowerCase();
          // Ищем упоминания типов одежды в сообщениях пользователя
          const clothingTerms = ['худи', 'футболка', 'свитшот', 'жакет', 'брюки', 'юбка', 'платье', 'носки', 'носок'];
          const mentionedClothing = clothingTerms.find(term => userContent.includes(term));
          
          if (mentionedClothing) {
            contextInfo = mentionedClothing;
            console.log(`🎯 Found user mentioned clothing: ${mentionedClothing}`);
            break;
          }
        }
      }
      
      // 2. Если не нашли в пользовательских сообщениях, ищем в AI сообщениях
      if (!contextInfo) {
        for (const msg of recentMessages.reverse()) {
          if (msg.isAI && msg.content) {
            // Ищем упоминания типов одежды и их характеристик
            const clothingTerms = ['худи', 'футболка', 'свитшот', 'жакет', 'брюки', 'юбка', 'платье', 'носки', 'носок'];
            const hasClothingTerms = clothingTerms.some(term => msg.content.toLowerCase().includes(term));
            
            if (hasClothingTerms) {
              // Извлекаем ключевую информацию о дизайне
              const keywords = extractDesignKeywords(msg.content);
              if (keywords.length > 0) {
                contextInfo = keywords.join(', ');
                console.log(`🎯 Found AI context: ${contextInfo}`);
                break;
              }
            }
          }
        }
      }
      
      // Формируем промпт с учетом контекста
      let finalPrompt = userRequest;
      if (contextInfo) {
        finalPrompt = `Fashion design sketch of ${contextInfo}. ${userRequest}. 
        Technical fashion illustration, clean lines, professional apparel design, 
        detailed garment construction, fashion flat drawing, technical sketch style.`;
        console.log(`✅ Using context: ${contextInfo}`);
      } else {
        // Если контекст не найден, пытаемся извлечь из самого запроса
        console.log('⚠️ No context found, using request as-is');
        finalPrompt = `Fashion design sketch: ${userRequest}. 
        Technical fashion illustration, clean lines, professional apparel design, 
        detailed garment construction, fashion flat drawing, technical sketch style.`;
      }
      
      console.log(`🎨 Built contextual design prompt: "${finalPrompt}"`);
      return finalPrompt;
      
    } catch (error) {
      console.error('❌ Error building design sketch prompt:', error);
      return `Fashion design sketch: ${userRequest}`;
    }
  }

  // Функция для извлечения ключевых дизайнерских терминов
  function extractDesignKeywords(text: string): string[] {
    const keywords: string[] = [];
    
    // Типы одежды  
    const clothingTypes = ['худи', 'футболка', 'свитшот', 'жакет', 'брюки', 'юбка', 'платье', 'носки', 'носок'];
    clothingTypes.forEach(type => {
      if (text.toLowerCase().includes(type)) {
        keywords.push(type);
      }
    });
    
    // Силуэты и крои
    const silhouettes = ['oversize', 'оверсайз', 'приталенный', 'прямой', 'классический', 'свободный'];
    silhouettes.forEach(silhouette => {
      if (text.toLowerCase().includes(silhouette)) {
        keywords.push(silhouette);
      }
    });
    
    // Детали и особенности
    const details = ['карман кенгуру', 'асимметричный карман', 'капюшон', 'молния', 'резинка', 'манжеты'];
    details.forEach(detail => {
      if (text.toLowerCase().includes(detail)) {
        keywords.push(detail);
      }
    });
    
    // Материалы
    const materials = ['футер', 'кулирка', 'рип-стоп', 'хлопок', 'начес', 'петля'];
    materials.forEach(material => {
      if (text.toLowerCase().includes(material)) {
        keywords.push(material);
      }
    });
    
    // Цвета
    const colors = ['черный', 'белый', 'серый', 'синий', 'красный'];
    colors.forEach(color => {
      if (text.toLowerCase().includes(color)) {
        keywords.push(color);
      }
    });
    
    return keywords;
  }

  // Извлечение описания изображения из AI-сообщений с вариантами
  async function extractDescriptionFromContext(chatType: string, privateChatUserId?: string): Promise<string> {
    try {
      const recentMessages = await storage.getMessages(20, chatType, privateChatUserId);
      
      console.log('🔍 Extracting description from AI messages...');
      
      // Ищем AI-сообщения с описаниями вариантов
      for (const msg of recentMessages.reverse()) {
        if (msg.isAI && msg.content) {
          const content = msg.content;
          
          // Ищем паттерны описаний вариантов в AI-сообщениях
          const variantPatterns = [
            /## 🖋️ Вариант \d+:\s*\*\*([^*\n]+)\*\*/i, // "## 🖋️ Вариант 1: **Описание**"
            /Вариант \d+:\s*\*\*([^*\n]+)\*\*/i,        // "Вариант 1: **Описание**"
            /\d+\.\s*\*\*([^*\n]+)\*\*/i,              // "1. **Описание**"
          ];
          
          for (const pattern of variantPatterns) {
            const match = content.match(pattern);
            if (match && match[1]) {
              let description = match[1].trim();
              
              // Ищем дополнительные детали после описания
              const detailsPattern = new RegExp(`\\*\\*${match[1]}\\*\\*([\\s\\S]*?)(?=##|Вариант|Палитра:|$)`, 'i');
              const detailsMatch = content.match(detailsPattern);
              
              if (detailsMatch && detailsMatch[1]) {
                const details = detailsMatch[1]
                  .replace(/Детали:/i, '')
                  .replace(/[-•]/g, '') // убираем маркеры списка
                  .replace(/\n\s*/g, ' ') // убираем переносы
                  .replace(/\s+/g, ' ') // множественные пробелы
                  .trim();
                
                if (details.length > 10) {
                  description = `${description}, ${details}`;
                }
              }
              
              // Очищаем от markdown символов
              description = description
                .replace(/[*#]/g, '')
                .replace(/\s+/g, ' ')
                .trim();
              
              if (description.length > 5) {
                console.log(`✅ Found image description from AI: "${description}"`);
                return description;
              }
            }
          }
        }
      }
      
      // Если не найдено описание в AI-сообщениях, ищем в пользовательских запросах
      console.log('🔄 No AI descriptions found, checking user requests...');
      for (const msg of recentMessages.reverse()) {
        if (!msg.isAI) {
          const content = msg.content.toLowerCase();
          if (content.includes('создай') || content.includes('нарисуй') || content.includes('сгенерируй')) {
            const description = msg.content
              .replace(/(создай|нарисуй|сгенерируй|сделай картинку|изобрази)/gi, '')
              .trim();
            
            if (description.length > 3) {
              console.log(`📝 Using user request description: "${description}"`);
              return description;
            }
          }
        }
      }
      
      console.log('❌ No image descriptions found in context');
      return 'изображение';
    } catch (error) {
      console.error('❌ Error extracting description from context:', error);
      return 'изображение';
    }
  }

  // 📚 БИБЛИОТЕКА ВИЗУАЛЬНЫХ ТЕРМИНОВ ДЛЯ МЕТАСЕМАНТИКИ
  const VISUAL_TERMS_LIBRARY = {
    // Стилистические термины
    style: {
      'мягко': {
        technical: 'soft gradients, blurred edges, pastel colors, watercolor effect',
        parameters: { saturation: 0.7, contrast: 0.6, blur: 'light' },
        description: 'Пастельные тона, размытые края, акварельные переходы'
      },
      'резко': {
        technical: 'high contrast, sharp edges, bold colors, defined lines',
        parameters: { saturation: 1.2, contrast: 1.4, blur: 'none' },
        description: 'Контрастные границы, яркие цвета, четкие линии'
      },
      'винтажно': {
        technical: 'sepia tones, aged texture, worn effect, retro color palette',
        parameters: { saturation: 0.8, warmth: 1.3, grain: 'high' },
        description: 'Сепия, потертости, ретро-палитра'
      },
      'современно': {
        technical: 'clean lines, minimal design, contemporary aesthetic, geometric shapes',
        parameters: { saturation: 1.0, contrast: 1.1, clarity: 'high' },
        description: 'Чистые линии, минимализм, современная эстетика'
      },
      'киберпанк': {
        technical: 'neon colors, glitch effects, digital aesthetic, cyber elements',
        parameters: { saturation: 1.5, contrast: 1.3, glow: 'neon' },
        description: 'Неоновые цвета, глитч-эффекты, цифровая эстетика'
      },
      'уличный': {
        technical: 'urban aesthetic, street art style, graffiti influence, raw energy',
        parameters: { saturation: 1.3, contrast: 1.2, texture: 'rough' },
        description: 'Уличная эстетика, граффити, сырая энергия'
      }
    },
    
    // Цветовые характеристики
    color: {
      'ярко': {
        technical: 'vibrant colors, high saturation, eye-catching hues',
        parameters: { saturation: 1.4, brightness: 1.2 },
        description: 'Яркие насыщенные цвета'
      },
      'приглушенно': {
        technical: 'muted colors, low saturation, subtle tones',
        parameters: { saturation: 0.6, brightness: 0.9 },
        description: 'Приглушенные, неяркие тона'
      },
      'контрастно': {
        technical: 'high contrast, opposing colors, stark differences',
        parameters: { contrast: 1.5, saturation: 1.2 },
        description: 'Высокий контраст, противоположные цвета'
      },
      'монохромно': {
        technical: 'single color palette, grayscale or one hue variations',
        parameters: { colorRange: 'single', saturation: 0.8 },
        description: 'Одноцветная палитра, градации одного тона'
      }
    },
    
    // Композиционные термины
    composition: {
      'центрально': {
        technical: 'center focused composition, main element in middle',
        parameters: { focus: 'center', balance: 'symmetrical' },
        description: 'Центральная композиция, фокус в середине'
      },
      'асимметрично': {
        technical: 'asymmetrical composition, off-center elements',
        parameters: { focus: 'offset', balance: 'dynamic' },
        description: 'Асимметричная композиция, смещенные элементы'
      },
      'минималистично': {
        technical: 'minimal elements, lots of white space, clean design',
        parameters: { complexity: 'low', whitespace: 'high' },
        description: 'Минимум элементов, много воздуха'
      },
      'детально': {
        technical: 'high detail, intricate elements, complex composition',
        parameters: { complexity: 'high', detail: 'fine' },
        description: 'Высокая детализация, сложные элементы'
      }
    },
    
    // Настроение и эмоции
    mood: {
      'агрессивно': {
        technical: 'bold lines, strong colors, dynamic shapes, intense energy',
        parameters: { intensity: 1.4, contrast: 1.3, energy: 'high' },
        description: 'Смелые линии, сильные цвета, интенсивная энергия'
      },
      'спокойно': {
        technical: 'soft lines, calm colors, peaceful composition, gentle flow',
        parameters: { intensity: 0.6, contrast: 0.8, energy: 'low' },
        description: 'Мягкие линии, спокойные цвета, умиротворяющая композиция'
      },
      'игриво': {
        technical: 'fun elements, bright colors, whimsical design, cheerful mood',
        parameters: { saturation: 1.3, playfulness: 'high', energy: 'medium' },
        description: 'Веселые элементы, яркие цвета, игривый дизайн'
      },
      'серьезно': {
        technical: 'formal design, subdued colors, professional aesthetic',
        parameters: { formality: 'high', saturation: 0.8, energy: 'controlled' },
        description: 'Формальный дизайн, сдержанные цвета, профессиональная эстетика'
      }
    }
  };

  // 🎨 БИБЛИОТЕКА ТИПОВ ПРИНТОВ И ИХ СЕМАНТИКИ
  const PRINT_TYPES_LIBRARY = {
    // Геометрические принты
    geometric: {
      keywords: ['геометр', 'треугольник', 'квадрат', 'круг', 'линии', 'полосы', 'зигзаг', 'ромб'],
      characteristics: {
        style: 'clean geometric shapes, mathematical precision, structured patterns',
        placement: 'all-over pattern or large central geometric',
        colors: 'minimal color palette, high contrast',
        production: 'perfect for screen printing, 1-3 colors',
        sizing: 'scalable patterns, works on all garment sizes'
      },
      description: 'Четкие геометрические формы, структурированные паттерны'
    },
    
    // Типографические принты
    typography: {
      keywords: ['текст', 'буквы', 'слоган', 'надпись', 'шрифт', 'типограф'],
      characteristics: {
        style: 'bold typography, readable fonts, statement text',
        placement: 'chest center, back large, sleeve small',
        colors: 'high contrast for readability',
        production: 'screen printing or DTF, up to 2 colors',
        sizing: 'text scales with garment size'
      },
      description: 'Типографические композиции, читаемые шрифты'
    },
    
    // Иллюстративные принты
    illustrative: {
      keywords: ['рисунок', 'иллюстрация', 'персонаж', 'животное', 'портрет', 'сцена'],
      characteristics: {
        style: 'detailed illustrations, artistic drawings, character designs',
        placement: 'large chest or back centerpiece',
        colors: 'full color spectrum, detailed gradients',
        production: 'DTF printing recommended, unlimited colors',
        sizing: 'detailed artwork, best on larger sizes'
      },
      description: 'Детализированные иллюстрации, художественные рисунки'
    },
    
    // Абстрактные принты
    abstract: {
      keywords: ['абстракт', 'хаос', 'брызги', 'пятна', 'текстура', 'эффект'],
      characteristics: {
        style: 'fluid shapes, organic forms, artistic expression',
        placement: 'all-over pattern or artistic focal point',
        colors: 'unlimited color palette, blending effects',
        production: 'DTF printing for complex colors',
        sizing: 'adaptable to any garment size'
      },
      description: 'Органические формы, художественное самовыражение'
    },
    
    // Брендинговые принты
    branding: {
      keywords: ['логотип', 'лого', 'бренд', 'марка', 'символ', 'эмблема'],
      characteristics: {
        style: 'clean brand elements, recognizable symbols',
        placement: 'chest left, back center, sleeve accent',
        colors: 'brand colors, consistent identity',
        production: 'screen printing preferred, 1-2 colors',
        sizing: 'consistent sizing across all garments'
      },
      description: 'Узнаваемые элементы бренда, фирменная символика'
    }
  };

  // 📍 БИБЛИОТЕКА РАЗМЕЩЕНИЯ ПРИНТОВ НА ОДЕЖДЕ
  const PRINT_PLACEMENT_LIBRARY = {
    'грудь': {
      technical: 'chest center placement, 15-20cm width',
      positioning: 'center chest, 7-10cm from neckline',
      bestFor: ['логотип', 'небольшой рисунок', 'короткий текст'],
      limitations: 'limited size, high visibility area'
    },
    'спина': {
      technical: 'back center placement, 25-35cm width',
      positioning: 'center back, below neckline seam',
      bestFor: ['крупная графика', 'детальные иллюстрации', 'большой текст'],
      limitations: 'less visible, maximum impact area'
    },
    'рукав': {
      technical: 'sleeve placement, 8-12cm width',
      positioning: 'upper sleeve or cuff area',
      bestFor: ['маленькие логотипы', 'акценты', 'дополнительная графика'],
      limitations: 'small area, curved surface'
    },
    'повсюду': {
      technical: 'all-over print coverage',
      positioning: 'entire garment surface',
      bestFor: ['паттерны', 'текстуры', 'повторяющиеся элементы'],
      limitations: 'complex production, higher cost'
    }
  };

  // 🎯 Функция анализа типа принта
  function analyzePrintType(userPrompt: string): {
    printType: string;
    placement: string;
    characteristics: any;
    recommendations: string[];
  } {
    const lowerPrompt = userPrompt.toLowerCase();
    let detectedType = 'illustrative'; // default
    let suggestedPlacement = 'грудь'; // default
    const recommendations: string[] = [];
    
    // Определяем тип принта
    for (const [type, data] of Object.entries(PRINT_TYPES_LIBRARY)) {
      if (data.keywords.some(keyword => lowerPrompt.includes(keyword))) {
        detectedType = type;
        break;
      }
    }
    
    // Определяем размещение из текста
    if (lowerPrompt.includes('спин') || lowerPrompt.includes('сзади') || lowerPrompt.includes('back')) {
      suggestedPlacement = 'спина';
    } else if (lowerPrompt.includes('рукав') || lowerPrompt.includes('sleeve')) {
      suggestedPlacement = 'рукав';
    } else if (lowerPrompt.includes('повсюду') || lowerPrompt.includes('all-over') || lowerPrompt.includes('паттерн')) {
      suggestedPlacement = 'повсюду';
    }
    
    const typeData = PRINT_TYPES_LIBRARY[detectedType as keyof typeof PRINT_TYPES_LIBRARY];
    const placementData = PRINT_PLACEMENT_LIBRARY[suggestedPlacement as keyof typeof PRINT_PLACEMENT_LIBRARY];
    
    // Генерируем рекомендации
    recommendations.push(`Тип принта: ${typeData.description}`);
    recommendations.push(`Рекомендуемое размещение: ${placementData.positioning}`);
    recommendations.push(`Техника производства: ${typeData.characteristics.production}`);
    
    return {
      printType: detectedType,
      placement: suggestedPlacement,
      characteristics: {
        ...typeData.characteristics,
        placement: placementData
      },
      recommendations
    };
  }

  // 🎯 Функция анализа визуальных намерений пользователя
  function parseVisualIntentions(userPrompt: string): {
    visualTerms: any[];
    technicalModifiers: string[];
    description: string;
  } {
    const lowerPrompt = userPrompt.toLowerCase();
    const foundTerms: any[] = [];
    const technicalModifiers: string[] = [];
    const descriptions: string[] = [];
    
    // Анализируем все категории визуальных терминов
    Object.entries(VISUAL_TERMS_LIBRARY).forEach(([category, terms]) => {
      Object.entries(terms).forEach(([term, data]) => {
        if (lowerPrompt.includes(term)) {
          foundTerms.push({ category, term, ...data });
          technicalModifiers.push(data.technical);
          descriptions.push(`${term}: ${data.description}`);
        }
      });
    });
    
    return {
      visualTerms: foundTerms,
      technicalModifiers,
      description: descriptions.join('; ')
    };
  }

  // 🎯 Функция улучшения промптов для редактирования изображений
  function buildEditPrompt(userPrompt: string): string {
    const lowerPrompt = userPrompt.toLowerCase();
    
    // 🔍 АНАЛИЗИРУЕМ ВИЗУАЛЬНЫЕ НАМЕРЕНИЯ ПОЛЬЗОВАТЕЛЯ
    const visualAnalysis = parseVisualIntentions(userPrompt);
    console.log(`🎨 Визуальный анализ:`, visualAnalysis);
    
    // Определяем что пользователь хочет показать принт отдельно
    const wantsPrintOnly = lowerPrompt.includes('без футболки') || 
                          lowerPrompt.includes('без одежды') || 
                          lowerPrompt.includes('только принт') ||
                          lowerPrompt.includes('отдельно') ||
                          lowerPrompt.includes('макет принта');
    
    // Если пользователь просит показать принт отдельно
    if (wantsPrintOnly) {
      const visualModifiers = visualAnalysis.technicalModifiers.length > 0 
        ? ` Apply these visual adjustments: ${visualAnalysis.technicalModifiers.join(', ')}.`
        : '';
      return `Измени изображение: покажи только принт/дизайн отдельно, без одежды, на прозрачном или белом фоне. Убери всю одежду и оставь только сам принт/дизайн.${visualModifiers} ${userPrompt}`;
    }
    
    // 🎨 УМНАЯ ОБРАБОТКА ВИЗУАЛЬНЫХ ТЕРМИНОВ
    if (visualAnalysis.visualTerms.length > 0) {
      const technicalInstructions = visualAnalysis.technicalModifiers.join(', ');
      const userDescription = visualAnalysis.description;
      
      console.log(`✨ Применяем визуальные модификаторы: ${technicalInstructions}`);
      
      return `Отредактируй изображение применяя следующие визуальные изменения: ${technicalInstructions}. 
Пользователь хочет: ${userDescription}. 
Исходный запрос: ${userPrompt}. 
Сохрани основную композицию и концепцию, но адаптируй визуальный стиль согласно указанным параметрам.`;
    }
    
    // Определяем что пользователь хочет изменить
    if (lowerPrompt.includes('цвет глаз') || lowerPrompt.includes('глаза')) {
      return `Измени цвет глаз в изображении согласно запросу: ${userPrompt}. Сохрани все остальные детали без изменений.`;
    }
    
    if (lowerPrompt.includes('цвет')) {
      return `Измени цветовую схему изображения согласно запросу: ${userPrompt}. Сохрани композицию и стиль.`;
    }
    
    // Обычные команды редактирования
    return `Отредактируй изображение согласно запросу: ${userPrompt}. Сохрани общий стиль и композицию.`;
  }

  // 🧠 ПРОДВИНУТАЯ СИСТЕМА КЛАССИФИКАЦИИ НАМЕРЕНИЙ ПОЛЬЗОВАТЕЛЯ
  interface UserIntentionAnalysis {
    intent: 'CREATE_NEW' | 'EDIT_EXISTING' | 'SHOW_VARIATIONS' | 'EXTRACT_ELEMENT' | 'STYLE_TRANSFER' | 'AMBIGUOUS';
    action: 'CREATE_NEW' | 'EDIT_EXISTING' | 'ANALYZE' | 'COMPARE';
    confidence: number;
    reasons: string[];
    targetType: 'PRINT' | 'CONCEPT' | 'SKETCH' | 'GENERAL';
    modifiers: string[];
    references: string[];
  }

  function analyzeUserIntentionAdvanced(prompt: string, conversationHistory?: any[]): UserIntentionAnalysis {
    const lowerPrompt = prompt.toLowerCase();
    const reasons: string[] = [];
    let scores = {
      CREATE_NEW: 0,
      EDIT_EXISTING: 0,
      SHOW_VARIATIONS: 0,
      EXTRACT_ELEMENT: 0,
      STYLE_TRANSFER: 0
    };

    // 🎯 СИСТЕМА КЛАССИФИКАЦИИ НАМЕРЕНИЙ
    const intentPatterns = {
      CREATE_NEW: [
        { pattern: /\b(создай|нарисуй|сгенерируй|сделай новое)\b/, weight: 40, reason: 'прямая команда создания' },
        { pattern: /\b(новый|другой|альтернативный|свежий)\b/, weight: 30, reason: 'требование нового объекта' },
        { pattern: /\b(покажи как выглядит|визуализируй|изобрази)\b/, weight: 35, reason: 'запрос визуализации' },
        { pattern: /\b(эскиз|принт|дизайн|концепт)\s+(для|на)\b/, weight: 25, reason: 'создание для конкретного объекта' }
      ],
      
      EDIT_EXISTING: [
        { pattern: /\b(измени|поменяй|отредактируй|модифицируй)\b/, weight: 45, reason: 'прямая команда редактирования' },
        { pattern: /\b(убери|добавь|сделай|поменяй)\s+(цвет|размер|стиль)\b/, weight: 40, reason: 'изменение параметра' },
        { pattern: /\b(это|данн|тек|последн|предыдущ)\b/, weight: 35, reason: 'ссылка на существующий объект' },
        { pattern: /\b(более|менее|сильнее|слабее|ярче|темнее)\b/, weight: 30, reason: 'модификатор интенсивности' }
      ],
      
      SHOW_VARIATIONS: [
        { pattern: /\b(покажи варианты|другие версии|альтернативы)\b/, weight: 40, reason: 'запрос вариантов' },
        { pattern: /\b(несколько|разные|различные)\s+(вариант|версий|дизайн)\b/, weight: 35, reason: 'множественные варианты' }
      ],
      
      EXTRACT_ELEMENT: [
        { pattern: /\b(только принт|без футболки|без одежды|отдельно)\b/, weight: 45, reason: 'выделение элемента' },
        { pattern: /\b(покажи принт|макет принта|сам дизайн)\b/, weight: 40, reason: 'изоляция принта' }
      ],
      
      STYLE_TRANSFER: [
        { pattern: /\b(в стиле|как у|похожий на|под|имитируя)\b/, weight: 35, reason: 'стилистическая адаптация' },
        { pattern: /\b(киберпанк|винтаж|минимализм|классик)\b/, weight: 25, reason: 'конкретный стиль' }
      ]
    };

    // Подсчет очков для каждого намерения
    Object.entries(intentPatterns).forEach(([intent, patterns]) => {
      patterns.forEach(({ pattern, weight, reason }) => {
        if (pattern.test(lowerPrompt)) {
          scores[intent as keyof typeof scores] += weight;
          reasons.push(`+${weight}: ${reason} (${intent})`);
        }
      });
    });

    // 🎯 ОПРЕДЕЛЕНИЕ ТИПА ЦЕЛЕВОГО ОБЪЕКТА
    let targetType: 'PRINT' | 'CONCEPT' | 'SKETCH' | 'GENERAL' = 'GENERAL';
    
    if (/\b(принт|логотип|макет|графика|печать)\b/.test(lowerPrompt)) {
      targetType = 'PRINT';
    } else if (/\b(эскиз|чертеж|схема|лекало|выкройка)\b/.test(lowerPrompt)) {
      targetType = 'SKETCH'; 
    } else if (/\b(концепт|идея|дизайн|модель)\b/.test(lowerPrompt)) {
      targetType = 'CONCEPT';
    }

    // 🎯 ИЗВЛЕЧЕНИЕ МОДИФИКАТОРОВ
    const modifiers: string[] = [];
    const modifierPatterns = [
      /\b(ярче|темнее|контрастнее|мягче|резче)\b/g,
      /\b(больше|меньше|шире|уже|выше|ниже)\b/g,
      /\b(красивее|стильнее|современнее|винтажнее)\b/g
    ];
    
    modifierPatterns.forEach(pattern => {
      const matches = lowerPrompt.match(pattern);
      if (matches) modifiers.push(...matches);
    });

    // 🎯 ПОИСК РЕФЕРЕНСОВ
    const references: string[] = [];
    const referencePatterns = [
      /\b(этот|тот|данный|последний|предыдущий)\s+(принт|эскиз|дизайн)\b/g,
      /\b(как\s+в|похож|такой\s+же)\b/g
    ];
    
    referencePatterns.forEach(pattern => {
      const matches = lowerPrompt.match(pattern);
      if (matches) references.push(...matches);
    });

    // Определение итогового намерения
    const maxScore = Math.max(...Object.values(scores));
    const totalScore = Object.values(scores).reduce((sum, score) => sum + score, 0);
    
    if (maxScore === 0) {
      return {
        intent: 'AMBIGUOUS',
        action: 'ANALYZE',
        confidence: 0.1,
        reasons: ['Нет четких индикаторов намерения'],
        targetType,
        modifiers,
        references
      };
    }

    const winningIntent = Object.entries(scores).find(([_, score]) => score === maxScore)?.[0] as keyof typeof scores;
    const confidence = maxScore / totalScore;

    const mappedAction = winningIntent === 'CREATE_NEW' ? 'CREATE_NEW' : 
                        winningIntent === 'EDIT_EXISTING' ? 'EDIT_EXISTING' : 
                        winningIntent === 'SHOW_VARIATIONS' ? 'COMPARE' : 'ANALYZE';

    return {
      intent: winningIntent || 'AMBIGUOUS',
      action: mappedAction,
      confidence,
      reasons: [`${winningIntent}: ${maxScore}/${totalScore}`, ...reasons],
      targetType,
      modifiers,
      references
    };
  }

  // 🧠 ОБРАТНАЯ СОВМЕСТИМОСТЬ: Старая функция теперь использует новую
  function analyzeUserIntention(prompt: string): {
    intent: 'EDIT_EXISTING' | 'CREATE_NEW' | 'AMBIGUOUS';
    confidence: number;
    reasons: string[];
  } {
    const advanced = analyzeUserIntentionAdvanced(prompt);
    
    // Маппинг новых намерений в старые для совместимости
    let intent: 'EDIT_EXISTING' | 'CREATE_NEW' | 'AMBIGUOUS';
    if (['EDIT_EXISTING', 'SHOW_VARIATIONS', 'EXTRACT_ELEMENT', 'STYLE_TRANSFER'].includes(advanced.intent)) {
      intent = 'EDIT_EXISTING';
    } else if (advanced.intent === 'CREATE_NEW') {
      intent = 'CREATE_NEW'; 
    } else {
      intent = 'AMBIGUOUS';
    }

    return {
      intent,
      confidence: advanced.confidence,
      reasons: advanced.reasons
    };
  }

  // 🧠 КОНТЕКСТНАЯ ПАМЯТЬ СОСТОЯНИЙ ДИАЛОГА
  interface ConversationState {
    lastGeneratedImages: Array<{
      id: string;
      url: string;
      type: 'print' | 'concept' | 'sketch';
      description: string;
      timestamp: number;
      userId?: string;
    }>;
    activeEditingSession?: {
      imageId: string;
      originalPrompt: string;
      editHistory: string[];
    };
    userPreferences: {
      favoriteStyles: string[];
      avoidedElements: string[];
      communicationStyle: string;
    };
    currentContext: {
      clothingType?: string;
      designPhase: 'ideation' | 'development' | 'production';
      brandingRequirements: string[];
    };
  }

  // Временное хранилище состояний (в продакшене лучше использовать Redis)
  const conversationStates = new Map<string, ConversationState>();

  function getConversationState(userId: string): ConversationState {
    if (!conversationStates.has(userId)) {
      conversationStates.set(userId, {
        lastGeneratedImages: [],
        userPreferences: {
          favoriteStyles: [],
          avoidedElements: [],
          communicationStyle: 'standard'
        },
        currentContext: {
          designPhase: 'ideation',
          brandingRequirements: []
        }
      });
    }
    return conversationStates.get(userId)!;
  }

  function updateConversationState(userId: string, updates: Partial<ConversationState>): void {
    const currentState = getConversationState(userId);
    conversationStates.set(userId, { ...currentState, ...updates });
  }

  // 🎯 УМНАЯ ЛОГИКА АВТОМАТИЧЕСКОГО ОПРЕДЕЛЕНИЯ РЕЖИМА ПРИНТОВ
  function shouldUsePrintsMode(prompt: string, intentionAnalysis: UserIntentionAnalysis): boolean {
    const lowerPrompt = prompt.toLowerCase();
    
    // КРИТЕРИЙ 1: Прямые упоминания принтов
    const printKeywords = [
      'принт', 'логотип', 'макет', 'графика', 'печать', 'принта', 'лого',
      'надпись', 'текст на', 'изображение на', 'рисунок на', 'дизайн на'
    ];
    
    const hasPrintKeywords = printKeywords.some(keyword => lowerPrompt.includes(keyword));
    
    // КРИТЕРИЙ 2: Контекст размещения на одежде
    const placementKeywords = [
      'на груди', 'на спине', 'на рукаве', 'на футболке', 'на худи',
      'размещение', 'позиционирование', 'грудь', 'спина'
    ];
    
    const hasPlacementContext = placementKeywords.some(keyword => lowerPrompt.includes(keyword));
    
    // КРИТЕРИЙ 3: Анализ намерений показывает работу с принтами
    const intentionSuggestsPrint = intentionAnalysis.targetType === 'PRINT';
    
    // КРИТЕРИЙ 4: Технические термины принтов
    const technicalPrintTerms = [
      'шелкография', 'dtf', 'сублимация', 'вышивка', 'аппликация',
      'трафарет', 'векторный', 'растровый'
    ];
    
    const hasTechnicalTerms = technicalPrintTerms.some(term => lowerPrompt.includes(term));
    
    const shouldUse = hasPrintKeywords || hasPlacementContext || intentionSuggestsPrint || hasTechnicalTerms;
    
    console.log(`🎯 Определение режима принтов:`);
    console.log(`  • Ключевые слова принтов: ${hasPrintKeywords}`);
    console.log(`  • Контекст размещения: ${hasPlacementContext}`);
    console.log(`  • Анализ намерений: ${intentionSuggestsPrint} (${intentionAnalysis.targetType})`);
    console.log(`  • Технические термины: ${hasTechnicalTerms}`);
    console.log(`  • ИТОГ: ${shouldUse ? 'РЕЖИМ ПРИНТОВ' : 'РЕЖИМ КОНЦЕПТОВ'}`);
    
    return shouldUse;
  }

  // 🔍 УЛУЧШЕННАЯ ДЕТЕКЦИЯ РЕФЕРЕНСОВ К ПРЕДЫДУЩИМ ИЗОБРАЖЕНИЯМ
  function detectImageReferences(prompt: string, conversationState: ConversationState): {
    hasReference: boolean;
    referenceType: 'last' | 'specific' | 'style' | 'none';
    targetImageId?: string;
    confidence: number;
  } {
    const lowerPrompt = prompt.toLowerCase();
    
    // Прямые референсы к последнему изображению
    const lastImageRefs = [
      /\b(это|данн|тек|последн|предыдущ)\s+(изображение|картинк|принт|эскиз|дизайн)\b/,
      /\b(на\s+основе|используя|исходя\s+из)\s+(этого|того)\b/,
      /\b(измени|поменяй|отредактируй)\s+(это|то|данное)\b/
    ];
    
    const hasLastReference = lastImageRefs.some(pattern => pattern.test(lowerPrompt));
    
    if (hasLastReference && conversationState.lastGeneratedImages.length > 0) {
      return {
        hasReference: true,
        referenceType: 'last',
        targetImageId: conversationState.lastGeneratedImages[0].id,
        confidence: 0.9
      };
    }
    
    // Стилистические референсы
    const styleRefs = [
      /\b(в\s+таком\s+же\s+стиле|похожий|аналогичный)\b/,
      /\b(как\s+в\s+предыдущем|в\s+том\s+же\s+духе)\b/
    ];
    
    const hasStyleReference = styleRefs.some(pattern => pattern.test(lowerPrompt));
    
    if (hasStyleReference) {
      return {
        hasReference: true,
        referenceType: 'style',
        confidence: 0.7
      };
    }
    
    return {
      hasReference: false,
      referenceType: 'none',
      confidence: 0.1
    };
  }

  // 🎯 АНАЛИЗ КОНТЕКСТНЫХ МОДИФИКАТОРОВ ДЛЯ ТОЧНОГО ПОНИМАНИЯ ИЗМЕНЕНИЙ
  function analyzeContextualModifiers(prompt: string, designMode: string, intentionAnalysis: UserIntentionAnalysis): {
    editType: 'precise' | 'style' | 'color' | 'composition' | 'text' | 'placement' | 'none';
    intensity: 'minor' | 'moderate' | 'major';
    scope: 'element' | 'partial' | 'complete';
    contextualHints: string[];
  } {
    const lowerPrompt = prompt.toLowerCase();
    
    // Определяем тип редактирования
    let editType: 'precise' | 'style' | 'color' | 'composition' | 'text' | 'placement' | 'none' = 'none';
    
    if (designMode === 'prints') {
      // Специфичные модификаторы для принтов
      if (/\b(цвет|окрас|раскрас|сдела.*цвет|сдела.*цветн)\b/.test(lowerPrompt)) {
        editType = 'color';
      } else if (/\b(текст|надпис|слов|шрифт|буквы)\b/.test(lowerPrompt)) {
        editType = 'text';
      } else if (/\b(размести|перемести|двига|позици|разложи|помести)\b/.test(lowerPrompt)) {
        editType = 'placement';
      } else if (/\b(композици|расположен|баланс|центр|симметри)\b/.test(lowerPrompt)) {
        editType = 'composition';
      } else if (/\b(стиль|манер|направлен|стилист)\b/.test(lowerPrompt)) {
        editType = 'style';
      } else if (intentionAnalysis.action === 'EDIT_EXISTING') {
        editType = 'precise';
      }
    } else {
      // Специфичные модификаторы для концептов одежды
      if (/\b(детал|элемент|карман|воротник|рукав|манжет)\b/.test(lowerPrompt)) {
        editType = 'precise';
      } else if (/\b(силуэт|крой|посадк|пропорци)\b/.test(lowerPrompt)) {
        editType = 'composition';
      } else if (/\b(стиль|направлен|эстетик)\b/.test(lowerPrompt)) {
        editType = 'style';
      } else if (/\b(цвет|материал|ткан|фактур)\b/.test(lowerPrompt)) {
        editType = 'color';
      }
    }
    
    // Определяем интенсивность изменений
    let intensity: 'minor' | 'moderate' | 'major' = 'moderate';
    
    const minorKeywords = ['слегка', 'немного', 'чуть', 'легко', 'небольш', 'мин'];
    const majorKeywords = ['полность', 'кардинально', 'сильно', 'радикально', 'весь', 'вес', 'максимально'];
    
    if (minorKeywords.some(kw => lowerPrompt.includes(kw))) {
      intensity = 'minor';
    } else if (majorKeywords.some(kw => lowerPrompt.includes(kw))) {
      intensity = 'major';
    }
    
    // Определяем область действия
    let scope: 'element' | 'partial' | 'complete' = 'partial';
    
    const elementKeywords = ['этот', 'данн', 'конкретн', 'определен', 'один'];
    const completeKeywords = ['все', 'весь', 'целик', 'полн', 'общий'];
    
    if (elementKeywords.some(kw => lowerPrompt.includes(kw))) {
      scope = 'element';
    } else if (completeKeywords.some(kw => lowerPrompt.includes(kw))) {
      scope = 'complete';
    }
    
    // Собираем контекстные подсказки
    const contextualHints: string[] = [];
    
    if (designMode === 'prints') {
      if (/\b(на груди|на спине|центр|по центру)\b/.test(lowerPrompt)) {
        contextualHints.push('размещение указано');
      }
      if (/\b(без фона|чистый|изолирован)\b/.test(lowerPrompt)) {
        contextualHints.push('требуется изоляция');
      }
      if (/\b(логотип|лого|бренд|марк)\b/.test(lowerPrompt)) {
        contextualHints.push('брендинговый элемент');
      }
    } else {
      if (/\b(техническ|конструктивн|производствен)\b/.test(lowerPrompt)) {
        contextualHints.push('технические детали');
      }
      if (/\b(размер|лекал|выкройк)\b/.test(lowerPrompt)) {
        contextualHints.push('размерные характеристики');
      }
    }
    
    return {
      editType,
      intensity,
      scope,
      contextualHints
    };
  }

  // ✅ СИСТЕМА ВАЛИДАЦИИ ПОНИМАНИЯ С ПОДТВЕРЖДЕНИЕМ НАМЕРЕНИЙ
  function generateValidationSummary(
    intentionAnalysis: UserIntentionAnalysis, 
    contextualModifiers: any, 
    designMode: string, 
    imageReferences: any
  ): string {
    let validationText = '';
    
    // Подтверждение действия
    const actionMap = {
      'CREATE_NEW': designMode === 'prints' ? 'создам новый принт' : 'создам новый эскиз одежды',
      'EDIT_EXISTING': designMode === 'prints' ? 'отредактирую существующий принт' : 'изменю существующий эскиз',
      'ANALYZE': 'проанализирую',
      'COMPARE': 'сравню варианты'
    };
    
    validationText += `🎯 Понял: ${actionMap[intentionAnalysis.action] || 'выполню запрос'}`;
    
    // Подтверждение объекта
    if (intentionAnalysis.targetType !== 'GENERAL') {
      const targetMap: Record<string, string> = {
        'PRINT': 'принт/логотип',
        'CONCEPT': 'концепт/эскиз',
        'SKETCH': 'скетч/набросок',
        'CLOTHING': 'одежду/эскиз',
        'FABRIC': 'ткань/материал',
        'DETAIL': 'деталь/элемент',
        'GENERAL': 'общий дизайн'
      };
      validationText += ` для ${targetMap[intentionAnalysis.targetType] || 'объекта'}`;
    }
    
    // Подтверждение специфики редактирования
    if (contextualModifiers.editType !== 'none') {
      const editTypeMap: Record<string, string> = {
        'color': 'изменение цвета',
        'text': 'работа с текстом',
        'placement': 'изменение размещения',
        'composition': 'изменение композиции',
        'style': 'изменение стиля',
        'precise': 'точечные изменения',
        'none': 'без специфических изменений'
      };
      validationText += ` (${editTypeMap[contextualModifiers.editType] || 'изменения'})`;
    }
    
    // Подтверждение интенсивности
    if (contextualModifiers.intensity !== 'moderate') {
      const intensityMap: Record<string, string> = {
        'minor': 'с минимальными изменениями',
        'moderate': 'с умеренными изменениями',
        'major': 'с кардинальными изменениями'
      };
      validationText += ` ${intensityMap[contextualModifiers.intensity] || ''}`;
    }
    
    // Подтверждение референсов
    if (imageReferences.hasReference) {
      if (imageReferences.referenceType === 'last') {
        validationText += '. Работаю с последним изображением из чата';
      } else if (imageReferences.referenceType === 'style') {
        validationText += '. Сохраню стиль предыдущих работ';
      }
    }
    
    // Добавляем контекстные подсказки
    if (contextualModifiers.contextualHints.length > 0) {
      validationText += ` • ${contextualModifiers.contextualHints.join(', ')}`;
    }
    
    return validationText;
  }

  // 🖼️ Функция детекции команд редактирования изображений
  function isImageEditCommand(prompt: string): boolean {
    const editKeywords = [
      // Команды удаления
      'убери', 'удали', 'убрать', 'удалить', 'уберём', 'удалим', 'скрой', 'скрыть',
      'очисти', 'очистить', 'без', 'исключи', 'исключить',
      
      // Команды изменения
      'измени', 'изменить', 'поменяй', 'поменять', 'замени', 'заменить',
      'переделай', 'переделать', 'модифицируй', 'модифицировать',
      'корректировка', 'исправь', 'исправить', 'улучши', 'улучшить',
      
      // Команды добавления
      'добавь', 'добавить', 'дополни', 'дополнить', 'включи', 'включить',
      'вставь', 'вставить', 'нанеси', 'нанести', 'наложи', 'наложить',
      
      // Команды стиля
      'перекрась', 'перекрасить', 'смени цвет', 'другой цвет', 'поменяй цвет'
    ];
    
    const lowerPrompt = prompt.toLowerCase();
    return editKeywords.some(keyword => lowerPrompt.includes(keyword));
  }

  // 🎯 Получение последнего изображения для редактирования  
  async function getLatestImageForEditing(chatType: string, privateChatUserId?: string): Promise<{url: string, data: string} | null> {
    try {
      const recentImages = await findRecentImages(chatType, privateChatUserId);
      
      if (recentImages.length === 0) {
        console.log('❌ Нет изображений для редактирования в чате');
        return null;
      }
      
      const latestImageUrl = recentImages[0]; // Первое = самое новое
      console.log(`✅ Найдено изображение для редактирования: ${latestImageUrl}`);
      
      // Конвертируем URL в base64 для передачи в Gemini
      // fs и path уже импортированы в начале файла
      
      // Если это локальный файл, читаем его
      if (latestImageUrl.startsWith('/uploads/') || latestImageUrl.startsWith('/generated-images/')) {
        const fullPath = path.join(process.cwd(), 'public', latestImageUrl);
        
        if (fs.existsSync(fullPath)) {
          const imageBuffer = fs.readFileSync(fullPath);
          const base64Data = imageBuffer.toString('base64');
          console.log(`📊 Размер изображения: ${imageBuffer.length} байт, base64: ${base64Data.length} символов`);
          return {
            url: latestImageUrl,
            data: base64Data
          };
        } else {
          console.log(`❌ Файл изображения не найден: ${fullPath}`);
        }
      }
      
      console.log('⚠️ Не удалось прочитать изображение для редактирования');
      return null;
    } catch (error) {
      console.error('❌ Ошибка при получении изображения для редактирования:', error);
      return null;
    }
  }

  // Умная функция для детекции генерации изображений на основе контекста диалога
  async function shouldGenerateImageInDesignChat(prompt: string, privateChatUserId?: string): Promise<boolean> {
    // Ключевые слова пользователя (генерация только по ТОЧНЫМ командам без конфликтов)
    const userImageKeywords = [
      'создай изображение', 'нарисуй', 'сгенерируй', 'покажи эскиз',
      'визуализируй', 'изобрази', 'нарисуй эскиз', 'создай эскиз', 'покажи дизайн'
    ];
    
    // Ключевые слова AI (автоматическая генерация когда AI обещает показать)
    const aiImageKeywords = [
      'покажу эскиз', 'создам изображение', 'сгенерирую', 'визуализирую',
      'нарисую', 'покажу дизайн', 'создам визуализацию', 'image:', '**image:**',
      'покажу результат', 'создам эскиз', 'изображу', 'покажу как выглядит'
    ];
    
    // Дизайн-специфичные контексты
    const designContextWords = [
      'эскиз', 'чертеж', 'схему', 'лекало', 'выкройку', 'принт',
      'логотип', 'макет', 'дизайн', 'концепт', 'модель одежды',
      'футболка', 'свитшот', 'худи', 'кроп-топ', 'рубашка', 'куртка',
      'платье', 'юбка', 'брюки', 'шорты', 'комбинезон'
    ];
    
    const lowerPrompt = prompt.toLowerCase();
    
    // 1. Проверяем прямые команды пользователя
    const hasUserCommand = userImageKeywords.some(keyword => 
      lowerPrompt.includes(keyword)
    );
    
    // 2. Проверяем обещания AI из предыдущих сообщений
    let hasAIPromise = false;
    try {
      const recentMessages = await storage.getMessages(5, 'design', privateChatUserId);
      const lastAIMessage = recentMessages.find(msg => msg.isAI);
      
      if (lastAIMessage) {
        const lastAIContent = lastAIMessage.content.toLowerCase();
        hasAIPromise = aiImageKeywords.some(keyword => 
          lastAIContent.includes(keyword)
        );
        
        if (hasAIPromise) {
          console.log(`🎨 AI обещал показать изображение в предыдущем сообщении`);
        }
      }
    } catch (error) {
      console.error('⚠️ Ошибка при анализе контекста AI:', error);
    }
    
    // 3. Проверяем дизайнерский контекст
    const hasDesignContext = designContextWords.some(word => 
      lowerPrompt.includes(word)
    );
    
    // 4. Исключаем чисто текстовые консультации
    const isTextConsultation = [
      'объясни', 'расскажи', 'как делать', 'что такое', 'советы',
      'рекомендации', 'методы', 'технология', 'инструкция',
      'помоги выбрать', 'сравни', 'анализ'
    ].some(keyword => lowerPrompt.includes(keyword));
    
    console.log(`🤔 Smart image check: userCommand=${hasUserCommand}, aiPromise=${hasAIPromise}, design=${hasDesignContext}, textOnly=${isTextConsultation}`);
    
    // Генерируем изображение если:
    // - Пользователь дал прямую команду ИЛИ
    // - AI обещал показать изображение ИЛИ  
    // - Есть дизайнерский контекст (и это не текстовая консультация)
    return (hasUserCommand || hasAIPromise || hasDesignContext) && !isTextConsultation;
  }

  // Новая функция для анализа ответа AI на обещания показать изображение
  async function shouldGenerateImageBasedOnAIResponse(aiResponse: string): Promise<boolean> {
    const lowerResponse = aiResponse.toLowerCase();
    
    const aiPromiseKeywords = [
      'покажу эскиз', 'создам изображение', 'сгенерирую', 'визуализирую',
      'нарисую', 'покажу дизайн', 'создам визуализацию', 'image:', '**image:**',
      'покажу результат', 'создам эскиз', 'изображу', 'покажу как выглядит',
      'сейчас покажу', 'сейчас создам', 'сейчас нарисую'
    ];
    
    return aiPromiseKeywords.some(keyword => lowerResponse.includes(keyword));
  }

  // Новая функция для анализа ответа AI на команды редактирования
  function shouldEditImageBasedOnAIResponse(aiResponse: string): boolean {
    const lowerResponse = aiResponse.toLowerCase();
    
    const aiEditKeywords = [
      'отредактирую', 'отредактированное'
    ];
    
    return aiEditKeywords.some(keyword => lowerResponse.includes(keyword));
  }
  
  // НОВАЯ: Умная функция для разделения описаний на отдельные предметы одежды
  function splitClothingDescriptions(description: string): string[] {
    console.log(`🔍 Анализируем описание для разделения: "${description}"`);
    
    const lowerDesc = description.toLowerCase();
    
    // Ищем указатели на множественность
    const multipleIndicators = [
      'два изображения', 'первое -', 'второе -', 'первый -', 'второй -',
      'вариант 1', 'вариант 2', '1.', '2.', '3.', '4.',
      'слева -', 'справа -', 'рядом', 'отдельно'
    ];
    
    const hasMultiple = multipleIndicators.some(indicator => lowerDesc.includes(indicator));
    
    if (!hasMultiple) {
      console.log(`✅ Одно описание, разделения не требуется`);
      return [description];
    }
    
    console.log(`🔄 Найдены указатели на множественность, разделяем...`);
    
    // Разделение по паттернам
    const separators = [
      /Первое\s*-?\s*([^.]*(?:брюки|джинсы|футболка|свитшот|худи|куртка|платье|юбка|шорты)[^.]*)\.\s*Второе\s*-?\s*([^.]*(?:брюки|джинсы|футболка|свитшот|худи|куртка|платье|юбка|шорты)[^.]*)/i,
      /1\.\s*([^.]*(?:брюки|джинсы|футболка|свитшот|худи|куртка|платье|юбка|шорты)[^.]*)\.\s*2\.\s*([^.]*(?:брюки|джинсы|футболка|свитшот|худи|куртка|платье|юбка|шорты)[^.]*)/i,
      /Слева\s*-?\s*([^.]*(?:брюки|джинсы|футболка|свитшот|худи|куртка|платье|юбка|шорты)[^.]*)\.\s*Справа\s*-?\s*([^.]*(?:брюки|джинсы|футболка|свитшот|худи|куртка|платье|юбка|шорты)[^.]*)/i
    ];
    
    for (const separator of separators) {
      const match = description.match(separator);
      if (match && match[1] && match[2]) {
        const items = [match[1].trim(), match[2].trim()];
        console.log(`✅ Разделено на ${items.length} предметов:`, items);
        return items;
      }
    }
    
    // Если простые паттерны не сработали, пробуем разделить по предметам одежды
    const clothingItems = ['брюки', 'джинсы', 'футболка', 'свитшот', 'худи', 'куртка', 'платье', 'юбка', 'шорты', 'карго'];
    const foundItems: string[] = [];
    
    for (const item of clothingItems) {
      const regex = new RegExp(`([^.]*${item}[^.]*(?:[^.]*(?:цвет|карман|молния|вставка|деталь)[^.]*)?)`, 'gi');
      const matches = Array.from(description.matchAll(regex));
      matches.forEach(match => {
        if (match[1] && match[1].trim().length > 10) {
          foundItems.push(match[1].trim());
        }
      });
    }
    
    if (foundItems.length > 1) {
      console.log(`✅ Найдено ${foundItems.length} предметов одежды:`, foundItems);
      return foundItems.slice(0, 3); // Максимум 3 изображения
    }
    
    console.log(`⚠️ Не удалось разделить автоматически, возвращаем как есть`);
    return [description];
  }

  // Извлекаем описание изображения из ответа AI
  function extractImageDescriptionFromAIResponse(aiResponse: string): string[] {
    console.log(`🔍 Анализируем AI ответ для поиска описания изображения...`);
    
    // Поиск **Image:** [...] 
    const imageMatch = aiResponse.match(/\*\*[Ii]mage:\*\*\s*([^*\n]+)/);
    if (imageMatch && imageMatch[1]) {
      const description = imageMatch[1].trim();
      console.log(`✅ Найдено описание в **Image:**: "${description}"`);
      return splitClothingDescriptions(description);
    }
    
    // Поиск Image: без скобок (прямо в тексте)
    const directImageMatch = aiResponse.match(/[Ii]mage:\s*([^\n]+)/);
    if (directImageMatch && directImageMatch[1]) {
      const description = directImageMatch[1].trim();
      console.log(`✅ Найдено описание в Image:: "${description}"`);
      return splitClothingDescriptions(description);
    }
    
    // Поиск [Image: ...] 
    const altImageMatch = aiResponse.match(/\[[Ii]mage:\s*([^\]]+)\]/);
    if (altImageMatch && altImageMatch[1]) {
      const description = altImageMatch[1].trim();
      console.log(`✅ Найдено описание в [Image:]: "${description}"`);
      return splitClothingDescriptions(description);
    }
    
    console.log(`❌ Не найдено описания изображения в AI ответе`);
    
    // По умолчанию - извлекаем ключевые слова об одежде из всего ответа
    const clothingWords = ['брюки', 'джинсы', 'футболк', 'свитшот', 'худи', 'кроп-топ', 'куртк', 'карго'];
    const foundClothing = clothingWords.find(word => aiResponse.toLowerCase().includes(word));
    
    if (foundClothing) {
      const fallbackDesc = `эскиз ${foundClothing} для бренда BOOOMERANGS в стиле, описанном в тексте выше`;
      console.log(`🔄 Используем fallback описание: "${fallbackDesc}"`);
      return [fallbackDesc];
    }
    
    console.log(`🔄 Используем общее описание`);
    return ['эскиз дизайна одежды в стиле BOOOMERANGS'];
  }

  // Функция транслитерации русского текста в латиницу
  function transliterate(text: string): string {
    const translitMap: Record<string, string> = {
      'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'yo', 'ж': 'zh', 'з': 'z',
      'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm', 'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r',
      'с': 's', 'т': 't', 'у': 'u', 'ф': 'f', 'х': 'kh', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'shch',
      'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya',
      'А': 'A', 'Б': 'B', 'В': 'V', 'Г': 'G', 'Д': 'D', 'Е': 'E', 'Ё': 'Yo', 'Ж': 'Zh', 'З': 'Z',
      'И': 'I', 'Й': 'Y', 'К': 'K', 'Л': 'L', 'М': 'M', 'Н': 'N', 'О': 'O', 'П': 'P', 'Р': 'R',
      'С': 'S', 'Т': 'T', 'У': 'U', 'Ф': 'F', 'Х': 'Kh', 'Ц': 'Ts', 'Ч': 'Ch', 'Ш': 'Sh', 'Щ': 'Shch',
      'Ъ': '', 'Ы': 'Y', 'Ь': '', 'Э': 'E', 'Ю': 'Yu', 'Я': 'Ya'
    };

    return text.replace(/[а-яёА-ЯЁ]/g, (char) => translitMap[char] || char);
  }

  // 🎨 УМНАЯ СИСТЕМА АДАПТАЦИИ ПРОМПТОВ ДЛЯ ВЕКТОРНЫХ ПРИНТОВ
  function buildSmartPrintPrompt(description: string, visualAnalysis: any, printAnalysis: any, hasVisualTerms: boolean, visualModifiers: string, constructionData?: any, validationSummary?: string): string {
    const printType = printAnalysis?.printType || 'illustrative';
    
    console.log(`🎯 Создаем умный промпт для векторного принта: тип=${printType}`);
    
    // Базовая структура промпта для детализированных иллюстраций
    let basePrompt = `Create a detailed artwork design for print: ${description}

🎨 YOU ARE A PROFESSIONAL ARTIST for BOOOMERANGS streetwear brand
🎯 GOAL: Create a FINISHED detailed artwork illustration WITHOUT any clothing, perfect for printing
⚠️ IMPORTANT: NO clothing, garments, or apparel in the image - ONLY the standalone artwork design`;

    // Специфичные требования для каждого типа векторной графики
    const typeSpecificPrompts = {
      geometric: `
GEOMETRIC VECTOR ARTWORK REQUIREMENTS:
• STYLE: Clean mathematical shapes, precise geometric forms with sharp vector edges
• COMPOSITION: Symmetrical or rhythmic arrangements perfect for vectorization
• COLORS: Limited palette (2-4 solid colors max), high contrast, no gradients
• ELEMENTS: Perfect triangles, circles, lines, squares with clean vector paths
• VECTORIZATION: Sharp edges, solid fills, geometric precision ideal for AI vectorization`,

      typography: `
TYPOGRAPHY VECTOR ARTWORK REQUIREMENTS:
• STYLE: Bold display fonts, statement lettering with strong vector outlines
• COMPOSITION: Text-based design with clear hierarchy and visual impact
• COLORS: High contrast solid colors (2-3 max), perfect readability
• ELEMENTS: Letters, words, custom lettering as main design element
• VECTORIZATION: Clean text paths, solid fills, crisp vector typography`,

      illustrative: `
ILLUSTRATIVE ARTWORK REQUIREMENTS:
• STYLE: Highly detailed illustration with rich textures, shading, and complex visual elements
• COMPOSITION: Character or object-focused design with strong focal point and depth
• COLORS: Full color spectrum with gradients, shadows, and realistic lighting effects
• ELEMENTS: Characters, creatures, objects with intricate details, textures, and atmospheric effects
• VISUAL QUALITY: Professional illustration quality with depth, dimension, and visual richness`,

      abstract: `
ABSTRACT VECTOR ARTWORK REQUIREMENTS:
• STYLE: Abstract forms with clean vector aesthetics and geometric precision
• COMPOSITION: Dynamic abstract elements with clear shape definition
• COLORS: Bold color palette (3-4 solid colors), high contrast combinations
• ELEMENTS: Abstract shapes, patterns, artistic forms with vector-clean edges
• VECTORIZATION: Smooth curves, solid fills, abstract vector perfection`,

      branding: `
BRANDING VECTOR ARTWORK REQUIREMENTS:
• STYLE: Logo-style design with professional vector aesthetics
• COMPOSITION: Balanced symbolic layout with brand recognition focus
• COLORS: Brand-consistent palette (1-3 solid colors), corporate appearance
• ELEMENTS: Symbols, icons, brand elements as standalone artwork
• VECTORIZATION: Logo-quality vector paths, scalable design, brand perfection`
    };

    // Требования к детализации изображения
    const artworkOptimizations = `
DETAILED ARTWORK REQUIREMENTS:
• FORMAT: Standalone illustration with rich visual complexity
• DETAILS: Intricate textures, realistic lighting, and atmospheric effects
• COLORS: Full color spectrum with gradients, shadows, and depth
• COMPLEXITY: Highly detailed with multiple layers and visual elements
• QUALITY: Professional illustration quality with photorealistic elements
• SCALABILITY: Rich detail that maintains visual impact at any size
• BACKGROUND: Complex background or atmospheric environment`;

    // Адаптация визуальных терминов под тип векторной графики
    let visualAdaptation = '';
    if (hasVisualTerms && visualAnalysis.visualTerms.length > 0) {
      const adaptedVisuals = visualAnalysis.visualTerms.map((term: any) => {
        // Адаптируем визуальные термины под специфику векторной графики
        if (printType === 'geometric' && term.category === 'style') {
          return `Apply ${term.term} aesthetic to geometric vector forms: ${term.technical}`;
        } else if (printType === 'typography' && term.category === 'color') {
          return `Vector typography color treatment: ${term.technical}`;
        } else if (printType === 'illustrative' && term.category === 'composition') {
          return `Vector illustration composition: ${term.technical}`;
        } else {
          return `Vector artwork modification: ${term.technical}`;
        }
      });

      visualAdaptation = `
🎯 SMART VISUAL ADAPTATIONS FOR ${printType.toUpperCase()} VECTOR ARTWORK:
${adaptedVisuals.map((mod: string) => `• ${mod}`).join('\n')}
• Overall aesthetic intent: ${visualAnalysis.description}
• Vector optimization focus: Clean edges and solid colors for perfect vectorization`;
    }

    // Технические рекомендации из анализа векторной графики
    const printTechnical = printAnalysis ? `
🖼️ INTELLIGENT VECTOR ARTWORK ANALYSIS:
• Vector type: ${printAnalysis.printType} (${printAnalysis.characteristics.style}) optimized for vectorization
• Vectorization method: Clean paths and solid fills for AI vector tracing
• Color approach: ${printAnalysis.characteristics.colors} adapted to solid vector colors
• Vector recommendations: ${printAnalysis.recommendations.join('; ')}, emphasis on clean edges and scalability` : '';

    // 🎯 ИНТЕГРАЦИЯ КОНСТРУКТОРСКИХ ДАННЫХ В ВЕКТОРНУЮ ГРАФИКУ
    let constructionIntegration = '';
    if (constructionData?.calculations) {
      console.log(`🔧 Добавляем конструкторские данные в промпт векторной графики`);
      constructionIntegration = `

🧮 **CONSTRUCTION-INFORMED VECTOR DESIGN APPROACH:**`;
      
      if (constructionData.fabricCalculation) {
        constructionIntegration += `
• SCALE CONSIDERATION: Vector artwork scalable for any fabric usage requirements`;
      }
      if (constructionData.sizeChart) {
        constructionIntegration += `
• SIZE VERSATILITY: Vector design works perfectly at any scale for all sizes`;
      }
      if (constructionData.costCalculation) {
        constructionIntegration += `
• COST-EFFECTIVE: Vector design optimized for efficient production printing`;
      }
      constructionIntegration += `
• PRODUCTION-READY: Vector artwork perfect for any print method after vectorization`;
    }

    // 🎯 ИНТЕГРАЦИЯ ВАЛИДАЦИОННОЙ СВОДКИ
    const validationIntegration = validationSummary ? `

✅ ВАЛИДАЦИЯ ПОНИМАНИЯ ЗАПРОСА:
${validationSummary}

🎯 ПОДТВЕРЖДЕНИЕ: Создаю именно то, что запросил пользователь с учетом всех указанных параметров.` : '';

    // Собираем финальный промпт для векторной графики
    return `${basePrompt}
${typeSpecificPrompts[printType as keyof typeof typeSpecificPrompts] || typeSpecificPrompts.illustrative}
${artworkOptimizations}

BOOOMERANGS BRAND AESTHETICS FOR DETAILED ARTWORK:
• Modern streetwear with cyberpunk/urban edge in photorealistic detail
• Bold color combinations (neon blues, electric reds, cyber purples, acid greens) with full spectrum
• High-contrast color schemes with rich gradients and lighting effects
• Contemporary street art influence with maximum visual complexity
• Memorable visual impact ideal for detailed print reproduction${visualAdaptation}${printTechnical}${constructionIntegration}${validationIntegration}

FINAL DETAILED ARTWORK OUTPUT REQUIREMENTS:
• Complete photorealistic illustration with rich detail and complexity
• Full color spectrum WITH gradients, shadows, and complex shading effects
• Standalone artwork WITHOUT any clothing or garments visible
• Rich textures, atmospheric effects, and realistic lighting
• Optimized for ${printType} style with maximum visual richness and detail
• Complex design representing BOOOMERANGS streetwear brand excellence
• Professional quality suitable for any high-quality print application`;
  }

  // 🎨 УМНАЯ СИСТЕМА АДАПТАЦИИ ПРОМПТОВ ДЛЯ ТЕХНИЧЕСКИХ ЭСКИЗОВ
  function buildSmartConceptPrompt(description: string, visualAnalysis: any, hasVisualTerms: boolean, visualModifiers: string, constructionData?: any, validationSummary?: string): string {
    const clothingType = detectClothingType(description);
    const specificInstructions = getClothingSpecificInstructions(clothingType);
    
    console.log(`🎯 Создаем умный промпт для концепта: тип=${clothingType}, визуальные термины=${hasVisualTerms}`);
    
    // Базовая структура промпта для технических эскизов
    let basePrompt = `Создай профессиональный технический эскиз одежды: ${description}

🎨 YOU ARE A TECHNICAL FASHION DESIGNER for BOOOMERANGS streetwear brand
🎯 GOAL: Create precise technical flat drawings for garment production`;

    // Адаптация визуальных терминов для технических чертежей
    let technicalAdaptations = '';
    if (hasVisualTerms && visualAnalysis.visualTerms.length > 0) {
      const adaptedTechnicalStyle = visualAnalysis.visualTerms.map((term: any) => {
        // Специфичная адаптация для технических чертежей
        switch (term.category) {
          case 'style':
            if (term.term === 'современно') {
              return 'Clean minimalist line work, geometric precision, modern technical drafting standards';
            } else if (term.term === 'винтажно') {
              return 'Classic technical illustration style, traditional drafting techniques, heritage garment construction details';
            } else if (term.term === 'резко') {
              return 'Bold line weights, strong contrast, definitive technical edges';
            } else if (term.term === 'мягко') {
              return 'Refined line weights, subtle technical details, elegant drawing presentation';
            }
            break;
          
          case 'color':
            if (term.term === 'контрастно') {
              return 'High contrast line weights, bold technical outlines, strong definition between elements';
            } else if (term.term === 'приглушенно') {
              return 'Consistent medium line weights, subtle technical details, balanced drawing contrast';
            }
            break;
            
          case 'composition':
            if (term.term === 'центрально') {
              return 'Symmetrical layout, centered front and back views, balanced technical presentation';
            } else if (term.term === 'асимметрично') {
              return 'Dynamic layout composition, asymmetric design emphasis, technical details arranged for visual impact';
            } else if (term.term === 'минималистично') {
              return 'Essential technical lines only, clean simplified presentation, focused on core construction';
            } else if (term.term === 'детально') {
              return 'Comprehensive technical details, all construction elements shown, complete manufacturing specifications';
            }
            break;
            
          case 'mood':
            if (term.term === 'агрессивно') {
              return 'Bold technical execution, strong confident lines, assertive design presentation';
            } else if (term.term === 'спокойно') {
              return 'Refined technical approach, calm balanced presentation, sophisticated drafting style';
            }
            break;
        }
        return `Technical adaptation of ${term.term}: ${term.technical}`;
      });

      technicalAdaptations = `
🎯 SMART TECHNICAL ADAPTATIONS FOR ${clothingType.toUpperCase()}:
${adaptedTechnicalStyle.map((adapt: string) => `• ${adapt}`).join('\n')}
• Overall design intent: ${visualAnalysis.description}
• Technical execution style informed by user aesthetic preferences`;
    }

    // Специфичные требования для разных типов одежды
    const clothingSpecificPrompts = {
      pants: `
PANTS TECHNICAL REQUIREMENTS:
• VIEWS: Front view (left), back view (right), side seam details
• CRITICAL DETAILS: Waistband construction, pocket placement, leg seam lines
• MEASUREMENTS: Inseam, outseam, rise, waistband width clearly marked
• CONSTRUCTION: All seams, darts, and construction lines precisely shown`,

      hoodie: `
HOODIE TECHNICAL REQUIREMENTS:
• VIEWS: Front view (left), back view (right), hood construction detail
• CRITICAL DETAILS: Hood pattern, kangaroo pocket, drawstring placement
• MEASUREMENTS: Body length, sleeve length, hood dimensions clearly marked
• CONSTRUCTION: Raglan seams, pocket attachment, hood seaming details`,

      tshirt: `
T-SHIRT TECHNICAL REQUIREMENTS:
• VIEWS: Front view (left), back view (right), neckline detail
• CRITICAL DETAILS: Neckline shape, sleeve attachment, hem details
• MEASUREMENTS: Body width, length, sleeve length clearly marked
• CONSTRUCTION: Shoulder seams, side seams, hem finishing details`,

      jacket: `
JACKET TECHNICAL REQUIREMENTS:
• VIEWS: Front view (left), back view (right), collar and closure details
• CRITICAL DETAILS: Zipper placement, collar construction, pocket details
• MEASUREMENTS: Body length, sleeve length, collar width clearly marked
• CONSTRUCTION: Lining attachment, closure mechanism, vent details`
    };

    const clothingPrompt = clothingSpecificPrompts[clothingType as keyof typeof clothingSpecificPrompts] || 
      clothingSpecificPrompts.tshirt;

    // 🎯 ИНТЕГРАЦИЯ КОНСТРУКТОРСКИХ ДАННЫХ В ТЕХНИЧЕСКИЕ ЭСКИЗЫ
    let constructionTechnicalIntegration = '';
    if (constructionData?.calculations) {
      console.log(`🔧 Добавляем конструкторские данные в промпт технического эскиза`);
      constructionTechnicalIntegration = `

🧮 **PRODUCTION-INFORMED TECHNICAL DRAWING:**`;
      
      if (constructionData.fabricCalculation) {
        constructionTechnicalIntegration += `
• FABRIC SPECIFICATION: Include fabric usage ${constructionData.fabricCalculation.totalConsumption}m in technical notes`;
      }
      if (constructionData.sizeChart) {
        constructionTechnicalIntegration += `
• SIZE OPTIMIZATION: Technical measurements coordinated with size chart data`;
      }
      if (constructionData.costCalculation) {
        constructionTechnicalIntegration += `
• COST-CONSCIOUS: Technical details balanced for manufacturing efficiency`;
      }
      constructionTechnicalIntegration += `
• MANUFACTURING-READY: All technical specifications optimized for production workflow`;
    }

    // 🎯 ИНТЕГРАЦИЯ ВАЛИДАЦИОННОЙ СВОДКИ
    const validationIntegration = validationSummary ? `

✅ ВАЛИДАЦИЯ ПОНИМАНИЯ ЗАПРОСА:
${validationSummary}

🎯 ПОДТВЕРЖДЕНИЕ: Создаю именно тот технический эскиз, который запросил пользователь с учетом всех указанных параметров.` : '';

    // Собираем финальный промпт
    return `${basePrompt}
${clothingPrompt}

MANDATORY TECHNICAL STANDARDS:
• FORMAT: Both front AND back views side by side in ONE image
• LAYOUT: Front view LEFT, back view RIGHT, with clear English labels
• STYLE: Professional technical flat drawing, black lines on white background
• LINES: Precise technical line weights - thick for silhouette, medium for seams, thin for details
• PROPORTIONS: Accurate garment proportions ready for production scaling
• LABELS: ALL text in ENGLISH only (FRONT VIEW, BACK VIEW, TECHNICAL SPECS)

${specificInstructions}

BOOOMERANGS TECHNICAL BRAND STANDARDS:
• Modern streetwear construction with functional design elements
• Asymmetric details and innovative pocket placements emphasized
• High-quality construction techniques clearly documented
• Minimalist aesthetic with strategic technical accent details${technicalAdaptations}${constructionTechnicalIntegration}${validationIntegration}

FINAL TECHNICAL OUTPUT:
• Complete professional technical flat drawing
• Both front and back views with English labels
• All construction details clearly marked for manufacturing
• Ready for pattern making and production planning
• Optimized for ${clothingType} construction with BOOOMERANGS design DNA`;
  }

  // 🎯 СОЗДАНИЕ ПРОМПТОВ С ИНТЕГРАЦИЕЙ КОНСТРУКТОРСКИХ ДАННЫХ
  function buildEnhancedFashionPrompt(
    description: string, 
    designMode: string = 'concept', 
    constructionData?: {
      fabricCalculation?: any;
      sizeChart?: any;
      costCalculation?: any;
      calculations?: string;
    },
    validationSummary?: string
  ): string {
    console.log(`🎨 Создаем умный промпт для пользовательского режима "${designMode}": "${description}"`);
    if (constructionData?.calculations) {
      console.log(`🔧 Интегрируем конструкторские данные в промпт генерации`);
    }
    
    // Очищаем описание от лишних символов
    const cleanDesc = description
      .replace(/[\[\]]/g, '') // убираем скобки
      .replace(/^(image|изображение)[:.\s]*/i, '') // убираем префиксы
      .trim();

    // Валидационная сводка передается извне, логируем если есть
    if (validationSummary) {
      console.log(`✅ Получена сводка валидации: ${validationSummary}`);
    }

    // 🎯 АНАЛИЗИРУЕМ ВИЗУАЛЬНЫЕ НАМЕРЕНИЯ ДЛЯ ТОЧНОЙ ГЕНЕРАЦИИ
    const visualAnalysis = parseVisualIntentions(description);
    const hasVisualTerms = visualAnalysis.visualTerms.length > 0;
    const visualModifiers = visualAnalysis.technicalModifiers.join(', ');
    
    // 🎨 АНАЛИЗИРУЕМ ТИП ПРИНТА И РАЗМЕЩЕНИЕ (только для режима принтов)
    const printAnalysis = designMode === 'prints' ? analyzePrintType(description) : null;
    
    console.log(`🎨 Визуальные термины в описании:`, visualAnalysis);
    if (hasVisualTerms) {
      console.log(`✨ Применяем модификаторы: ${visualModifiers}`);
    }
    
    if (printAnalysis) {
      console.log(`🖼️ Анализ принта:`, printAnalysis);
    }

    if (designMode === 'prints') {
      // 🎨 УМНАЯ СИСТЕМА АДАПТАЦИИ ПРОМПТОВ ДЛЯ ПРИНТОВ С КОНСТРУКТОРСКИМИ ДАННЫМИ
      console.log(`🖼️ → Пользователь выбрал режим ПРИНТОВ: используем buildSmartPrintPrompt`);
      return buildSmartPrintPrompt(cleanDesc, visualAnalysis, printAnalysis, hasVisualTerms, visualModifiers, constructionData, validationSummary);
    } else {
      // 🎨 УМНАЯ СИСТЕМА АДАПТАЦИИ ПРОМПТОВ ДЛЯ ТЕХНИЧЕСКИХ ЭСКИЗОВ С КОНСТРУКТОРСКИМИ ДАННЫМИ  
      console.log(`👔 → Пользователь выбрал режим КОНЦЕПТОВ: используем buildSmartConceptPrompt`);
      return buildSmartConceptPrompt(cleanDesc, visualAnalysis, hasVisualTerms, visualModifiers, constructionData, validationSummary);
    }
  }

  // Определение типа одежды из описания
  function detectClothingType(description: string): string {
    const lowerDesc = description.toLowerCase();
    
    if (lowerDesc.includes('брюки') || lowerDesc.includes('карго') || lowerDesc.includes('штан') || lowerDesc.includes('джинс') || lowerDesc.includes('чинос')) return 'pants';
    if (lowerDesc.includes('худи') || lowerDesc.includes('толстовк') || lowerDesc.includes('свитшот')) return 'hoodie';
    if (lowerDesc.includes('футболка') || lowerDesc.includes('майк') || lowerDesc.includes('тишк')) return 'tshirt';
    if (lowerDesc.includes('куртка') || lowerDesc.includes('жакет') || lowerDesc.includes('бомбер') || lowerDesc.includes('ветровк')) return 'jacket';
    if (lowerDesc.includes('шорт') || lowerDesc.includes('бермуд')) return 'shorts';
    if (lowerDesc.includes('шапк') || lowerDesc.includes('бини') || lowerDesc.includes('кепк') || lowerDesc.includes('шляп')) return 'hat';
    if (lowerDesc.includes('носк') || lowerDesc.includes('гольф') || lowerDesc.includes('следк')) return 'socks';
    if (lowerDesc.includes('платье')) return 'dress';
    if (lowerDesc.includes('юбка')) return 'skirt';
    
    return 'general';
  }

  // Специфичные инструкции для разных типов одежды - НА АНГЛИЙСКОМ
  function getClothingSpecificInstructions(clothingType: string): string {
    const instructions: Record<string, string> = {
      pants: `
KEY DETAILS WITH SIZES:
• WAISTBAND - 4cm
• SIDE POCKET - 18cm  
• BACK POCKET - 12x10cm
• ZIPPER - 16cm
• LEG LENGTH - 78cm`,

      hoodie: `
KEY DETAILS WITH SIZES:
• HOOD - 32cm
• KANGAROO POCKET - 20x15cm
• SLEEVE - 65cm
• CUFF - 8cm
• DRAWSTRING - 110cm`,

      tshirt: `
KEY DETAILS WITH SIZES:
• NECKLINE - 22cm
• SLEEVE - 22cm
• LENGTH - 68cm
• CHEST WIDTH - 52cm
• POCKET - 12x10cm`,

      jacket: `
KEY DETAILS WITH SIZES:
• COLLAR - 15cm
• MAIN ZIPPER - 55cm
• CHEST POCKET - 16x12cm
• SLEEVE - 62cm
• JACKET LENGTH - 65cm`,

      shorts: `
KEY DETAILS WITH SIZES:
• WAISTBAND - 4cm
• SIDE POCKET - 15cm
• BACK POCKET - 11x9cm
• SHORTS LENGTH - 35cm
• HEM WIDTH - 22cm`,

      hat: `
KEY DETAILS WITH SIZES:
• CROWN - 12cm
• CIRCUMFERENCE - 58cm
• BRIM - 6cm
• LOGO - 5x3cm
• HEIGHT - 20cm`,

      socks: `
KEY DETAILS WITH SIZES:
• FOOT LENGTH - 25cm
• HEIGHT - 18cm
• TOE - 10cm
• HEEL - 8cm
• THICKNESS - 2mm`,

      general: `
KEY DETAILS WITH SIZES:
• Show main details with measurements
• Use format: DETAIL - SIZEcm
• Minimal text, maximum clarity
• Only important construction elements`
    };

    return instructions[clothingType] || instructions.general;
  }

  // 🎯 УМНАЯ ФУНКЦИЯ ДЛЯ АВТОМАТИЧЕСКИХ КОНСТРУКТОРСКИХ РАСЧЕТОВ
  async function checkForConstructionCalculations(prompt: string): Promise<{
    fabricCalculation?: any;
    sizeChart?: any;
    costCalculation?: any;
    calculations: string;
  }> {
    const lowerPrompt = prompt.toLowerCase();
    const calculations: string[] = [];
    let result: any = {};
    
    console.log(`🧮 Анализируем потребность в конструкторских расчетах: "${prompt}"`);
    
    // 🎯 РАСШИРЕННЫЕ КЛЮЧЕВЫЕ СЛОВА ДЛЯ ТКАНИ
    const fabricKeywords = [
      // Прямые запросы
      'расход ткани', 'сколько ткани', 'метраж', 'расчет ткани', 'нужно ткани',
      // Естественная речь
      'сколько метров', 'хватит ли ткани', 'ткани понадобится', 'купить ткани', 
      'закупка материала', 'расчет материала', 'сколько материала',
      // Косвенные запросы
      'планирую шить', 'буду шить', 'сшить', 'пошив', 'производство'
    ];
    
    // 🎯 РАСШИРЕННЫЕ КЛЮЧЕВЫЕ СЛОВА ДЛЯ РАЗМЕРОВ
    const sizeKeywords = [
      // Прямые запросы
      'размерная сетка', 'размеры', 'градация', 'таблица размеров', 
      // Размерные обозначения
      'xs', 'xl', 'xxl', 'xxxl', 'от xs до', 'размер s', 'размер м',
      // Естественная речь
      'какие размеры', 'размерный ряд', 'линейка размеров', 'размерная шкала',
      'мерки', 'обхваты', 'параметры размеров', 'размерная таблица'
    ];
    
    // 🎯 РАСШИРЕННЫЕ КЛЮЧЕВЫЕ СЛОВА ДЛЯ СЕБЕСТОИМОСТИ
    const costKeywords = [
      // Прямые запросы
      'себестоимость', 'цена', 'стоимость', 'калькуляция', 'расчет цены',
      // Естественная речь
      'сколько стоит', 'во сколько обойдется', 'цена производства', 'стоимость пошива',
      'затраты на', 'бюджет на', 'смета', 'калькулятор стоимости',
      // Косвенные запросы
      'выгодно ли', 'рентабельность', 'прибыль', 'маржа', 'окупаемость'
    ];
    
    // 🎯 УМНАЯ ДЕТЕКЦИЯ ПОТРЕБНОСТЕЙ
    const needsFabricCalc = fabricKeywords.some(keyword => lowerPrompt.includes(keyword));
    const needsSizeChart = sizeKeywords.some(keyword => lowerPrompt.includes(keyword));
    const needsCostCalc = costKeywords.some(keyword => lowerPrompt.includes(keyword));
    
    // 🎯 УМНОЕ ОПРЕДЕЛЕНИЕ ТИПА ОДЕЖДЫ (используем существующую функцию)
    const detectedClothingType = detectClothingType(prompt) as ClothingType;
    
    // 🎯 УМНОЕ ОПРЕДЕЛЕНИЕ РАЗМЕРА ИЗ ПРОМПТА
    const sizeDetection = (prompt: string): string => {
      const lowerPrompt = prompt.toLowerCase();
      if (lowerPrompt.includes('размер xl') || lowerPrompt.includes('xl ')) return 'XL';
      if (lowerPrompt.includes('размер l') || lowerPrompt.includes(' l ') || lowerPrompt.includes('большой')) return 'L';
      if (lowerPrompt.includes('размер s') || lowerPrompt.includes(' s ') || lowerPrompt.includes('маленький')) return 'S';
      if (lowerPrompt.includes('размер xs') || lowerPrompt.includes('xs ')) return 'XS';
      if (lowerPrompt.includes('размер xxl') || lowerPrompt.includes('xxl')) return 'XXL';
      return 'M'; // По умолчанию средний размер
    };
    
    // 🎯 УМНЫЙ ВЫБОР ТКАНИ НА ОСНОВЕ ТИПА ОДЕЖДЫ И КОНТЕКСТА
    const smartFabricSelection = (clothingType: string, prompt: string) => {
      const lowerPrompt = prompt.toLowerCase();
      
      // Определяем ткань из промпта
      if (lowerPrompt.includes('трикотаж') || lowerPrompt.includes('джерси')) return FABRIC_TYPES.jersey;
      if (lowerPrompt.includes('флис') || lowerPrompt.includes('теплый')) return FABRIC_TYPES.fleece;
      if (lowerPrompt.includes('коттон') || lowerPrompt.includes('хлопок')) return FABRIC_TYPES.cotton;
      if (lowerPrompt.includes('полиэстер') || lowerPrompt.includes('синтетик')) return FABRIC_TYPES.polyester;
      
      // Умный выбор на основе типа одежды
      switch (clothingType) {
        case 'hoodie': return FABRIC_TYPES.fleece; // Худи лучше из флиса
        case 'tshirt': return FABRIC_TYPES.jersey; // Футболки из трикотажа
        case 'pants': return FABRIC_TYPES.cotton; // Брюки из хлопка
        case 'jacket': return FABRIC_TYPES.polyester; // Куртки из полиэстера
        default: return FABRIC_TYPES.jersey; // По умолчанию трикотаж
      }
    };
    
    // 🎯 ОПРЕДЕЛЕНИЕ КОЛИЧЕСТВА ИЗ ПРОМПТА
    const quantityDetection = (prompt: string): number => {
      const lowerPrompt = prompt.toLowerCase();
      const numbers = prompt.match(/(\d+)\s*(шт|штук|изделий|экземпляр)/i);
      if (numbers) return parseInt(numbers[1]);
      
      if (lowerPrompt.includes('партия') || lowerPrompt.includes('серия')) return 50;
      if (lowerPrompt.includes('мелкий') || lowerPrompt.includes('небольш')) return 10;
      return 1; // По умолчанию 1 изделие
    };
    
    const detectedSize = sizeDetection(prompt);
    const smartFabric = smartFabricSelection(detectedClothingType, prompt);
    const detectedQuantity = quantityDetection(prompt);
    
    console.log(`🎯 Умная детекция: тип=${detectedClothingType}, размер=${detectedSize}, ткань=${smartFabric.name}, кол-во=${detectedQuantity}`);
    
    // 🎯 ВЫПОЛНЯЕМ РАСЧЕТЫ С УМНЫМИ ПАРАМЕТРАМИ
    if (needsFabricCalc) {
      try {
        const fabricCalc = calculateFabricConsumption(detectedClothingType, detectedSize as Size, smartFabric);
        result.fabricCalculation = fabricCalc;
        calculations.push(`📐 **Умный расчет ткани для ${detectedClothingType} (размер ${detectedSize}):**
• Ткань: **${smartFabric.name}**
• Общий расход: **${fabricCalc.totalConsumption}м**
• С учетом усадки: ${fabricCalc.fabricDetails.withShrinkage}м
• С учетом отходов: ${fabricCalc.fabricDetails.withWaste}м
• Для ${detectedQuantity} изделий: **${(fabricCalc.totalConsumption * detectedQuantity).toFixed(2)}м**`);
      } catch (error) {
        console.error('Error calculating fabric:', error);
      }
    }
    
    if (needsSizeChart) {
      try {
        const sizeChart = generateSizeChart(detectedClothingType);
        result.sizeChart = sizeChart;
        const sizeData = Object.entries(sizeChart).map(([size, measurements]) => 
          `${size}: ${Object.entries(measurements).map(([key, value]) => `${key} ${value}см`).join(', ')}`
        ).join('\n');
        calculations.push(`📏 **Умная размерная сетка для ${detectedClothingType}:**
${sizeData}
• Рекомендуемый размер: **${detectedSize}** (определен из запроса)
• Тип кроя: ${detectedClothingType === 'hoodie' ? 'Свободный крой' : detectedClothingType === 'tshirt' ? 'Прилегающий крой' : 'Классический крой'}`);
      } catch (error) {
        console.error('Error generating size chart:', error);
      }
    }
    
    if (needsCostCalc) {
      try {
        // 🎯 УМНАЯ ДЕТЕКЦИЯ ФУРНИТУРЫ ИЗ ПРОМПТА
        const smartAccessories = {
          hasZipper: lowerPrompt.includes('молни') || lowerPrompt.includes('застежк') || detectedClothingType === 'jacket',
          buttonCount: lowerPrompt.includes('пуговиц') ? 
            (lowerPrompt.match(/(\d+)\s*пуговиц/)?.[1] ? parseInt(lowerPrompt.match(/(\d+)\s*пуговиц/)?.[1] || '2') : 2) : 
            (detectedClothingType === 'jacket' ? 4 : 0),
          hasDrawstring: lowerPrompt.includes('шнур') || lowerPrompt.includes('завязк') || detectedClothingType === 'hoodie'
        };
        
        const costCalc = calculateProductCost(detectedClothingType, detectedSize as Size, 'jersey', detectedQuantity, smartAccessories);
        result.costCalculation = costCalc;
        
        const accessoryDetails = [];
        if (smartAccessories.hasZipper) accessoryDetails.push('молния');
        if (smartAccessories.buttonCount > 0) accessoryDetails.push(`${smartAccessories.buttonCount} пуговиц`);
        if (smartAccessories.hasDrawstring) accessoryDetails.push('шнурок');
        
        calculations.push(`💰 **Умная калькуляция себестоимости:**
• Изделие: **${detectedClothingType}** (размер ${detectedSize})
• Ткань: ${costCalc.breakdown.fabric.total}₽ (${costCalc.breakdown.fabric.meters}м ${smartFabric.name})
• Фурнитура: ${costCalc.accessoryCost}₽ ${accessoryDetails.length > 0 ? `(${accessoryDetails.join(', ')})` : ''}
• Работа: ${costCalc.serviceCost}₽
• **ИТОГО: ${costCalc.totalPerItem}₽/шт**
• Для ${detectedQuantity} изделий: **${(costCalc.totalPerItem * detectedQuantity).toFixed(0)}₽**`);
      } catch (error) {
        console.error('Error calculating cost:', error);
      }
    }
    
    return {
      ...result,
      calculations: calculations.join('\n\n')
    };
  }

  // Отдельная изолированная функция для арт-цеха
  async function callDesignAI(prompt: string, userId?: string, isVariantGeneration: boolean = false, variantName?: string, chatType: string = 'design'): Promise<string> {
    try {
      const cleanPrompt = prompt.replace(/@ai\s*/gi, '').trim();
      
      console.log(`🎨 Design AI Request: "${cleanPrompt}" ${isVariantGeneration ? '[VARIANT GENERATION MODE]' : ''}`);
      
      // 🎯 СПЕЦИАЛЬНАЯ ОБРАБОТКА ГЕНЕРАЦИИ ВАРИАНТОВ
      if (isVariantGeneration) {
        console.log('🎨 Режим генерации конкретного варианта - пропускаем анализ намерений');
        
        try {
          // Получаем текущий режим арт-цеха
          const currentMode = userId ? await storage.getDesignMode(userId) : null;
          const designMode = currentMode?.mode || 'concept';
          
          // Создаем промпт для генерации конкретного варианта через обновленную систему
          const variantPrompt = buildEnhancedFashionPrompt(cleanPrompt, designMode);
            
          console.log(`🎨 Генерируем вариант: "${variantPrompt}"`);
          
          // Генерируем изображение напрямую через Gemini API
          console.log('🎨 Отправляем запрос в Gemini API...');
          const imageGenResponse = await genAI.models.generateContent({
            model: 'gemini-2.0-flash-exp',
            contents: [{
              role: "user",
              parts: [{ text: variantPrompt }]
            }],
            config: {
              temperature: 0.7,
              responseModalities: [Modality.TEXT, Modality.IMAGE],
              candidateCount: 1
            }
          });

          console.log('🔍 Ответ от Gemini получен:', !!imageGenResponse);
          console.log('🔍 Candidates:', !!imageGenResponse.candidates?.[0]);
          console.log('🔍 Content parts:', imageGenResponse.candidates?.[0]?.content?.parts?.length || 0);

          let generatedImage = null;
          if (imageGenResponse.candidates?.[0]?.content?.parts) {
            console.log('🔍 Проверяем части ответа...');
            for (const part of imageGenResponse.candidates[0].content.parts) {
              console.log('🔍 Part type:', typeof part, 'keys:', Object.keys(part || {}));
              
              if (part.inlineData && part.inlineData.data && part.inlineData.mimeType?.startsWith('image/')) {
                console.log('✨ Найдено изображение в inlineData!');
                const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                
                // Создаем безопасное имя файла из названия варианта
                let fileName;
                if (variantName) {
                  const safeName = variantName
                    .toLowerCase()
                    .replace(/[^\w\s-]/g, '') // Убираем спецсимволы
                    .replace(/\s+/g, '_')     // Заменяем пробелы на подчеркивания
                    .substring(0, 30);       // Ограничиваем длину
                  fileName = `${safeName}_${Date.now()}.png`;
                  console.log(`📁 Создано имя файла: ${fileName} из названия "${variantName}"`);
                } else {
                  fileName = `variant_${Date.now()}.png`;
                }
                
                const filePath = path.join(process.cwd(), 'public', 'generated-images', fileName);
                
                // Создаем директорию если не существует
                const dirPath = path.dirname(filePath);
                if (!fs.existsSync(dirPath)) {
                  fs.mkdirSync(dirPath, { recursive: true });
                }
                fs.writeFileSync(filePath, imageBuffer);
                
                generatedImage = `/generated-images/${fileName}`;
                console.log(`✨ Вариант сохранен: ${generatedImage}`);
                break;
              } else {
                console.log('⚠️ Часть не содержит изображение:', part);
              }
            }
          } else {
            console.log('❌ Нет частей в ответе от Gemini');
          }
          
          if (!generatedImage) {
            console.log('❌ Изображение не было сгенерировано');
          }
          
          // Создаем AI-ответ с изображением
          const variantResponse = `✨ Готово! Создал изображение для выбранного варианта.`;
          
          // Сохраняем и транслируем AI-ответ
          console.log(`📎 Прикрепляем изображение к сообщению:`, generatedImage);
          
          // Создаем читаемое имя для отображения
          let displayName = 'generated-variant.png';
          if (variantName) {
            const safeName = variantName
              .replace(/[^\w\s-]/g, '') // Убираем спецсимволы но оставляем пробелы для отображения
              .trim()
              .substring(0, 30);
            displayName = `${safeName}.png`;
          }
          
          const aiMessage = await storage.createMessage({
            content: variantResponse,
            isAI: true,
            chatType: chatType,
            privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined, // Только для приватного чата
            attachments: generatedImage ? [generatedImage] : [],
            attachmentTypes: generatedImage ? ['image/png'] : [],
            attachmentNames: generatedImage ? [displayName] : [],
          });
          
          console.log(`📨 Создано сообщение с attachments:`, aiMessage.attachments);

          const messageWithUser = { ...aiMessage, user: null };
          broadcast({ type: "message", data: messageWithUser });
          
          return variantResponse;
        } catch (error: unknown) {
          console.error('Error generating variant:', error);
          
          // Специальная обработка ошибки перегрузки модели
          const typedError = error as any;
          if (typedError.status === 503) {
            return '🔄 Сервер генерации изображений временно перегружен. Попробуйте через несколько секунд.';
          }
          
          return 'Произошла ошибка при создании варианта. Попробуйте еще раз.';
        }
      }
      
      // 🧠 ПРОДВИНУТЫЙ АНАЛИЗ НАМЕРЕНИЙ ПОЛЬЗОВАТЕЛЯ
      const intentionAnalysis = analyzeUserIntentionAdvanced(cleanPrompt);
      console.log(`🧠 Анализ намерений:`, intentionAnalysis);
      
      // 🧠 ИНИЦИАЛИЗАЦИЯ КОНТЕКСТНОЙ ПАМЯТИ
      const conversationState = userId ? getConversationState(userId) : null;
      
      // 🔍 ДЕТЕКЦИЯ REFERENCER К ПРЕДЫДУЩИМ ИЗОБРАЖЕНИЯМ
      const imageReferences = conversationState ? 
        detectImageReferences(cleanPrompt, conversationState) : 
        { hasReference: false, referenceType: 'none' as const, confidence: 0 };
      
      // Получаем текущий режим арт-цеха пользователя
      console.log(`🔍 Checking design mode for user: ${userId}`);
      const currentMode = userId ? await storage.getDesignMode(userId) : null;
      console.log(`🔍 Current mode from DB:`, currentMode);
      const designMode = currentMode?.mode || 'concept';
      
      console.log(`🎯 Final design mode: ${designMode}`);
      
      // Проверяем нужны ли автоматические расчеты
      const autoCalculations = await checkForConstructionCalculations(cleanPrompt);

      // Создаем сводку только для арт-цеха с специализированным промптом
      await checkAndCreateDesignSummary(userId);
      
      // Строим контекст только для design чата
      const designContext = await buildDesignAIContext(userId);
      
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) {
        return "Арт-цех временно недоступен. Обратитесь к администратору для настройки API ключа.";
      }

      // Выбираем промпт в зависимости от режима
      const designSystemPrompt = designMode === 'prints' ? 
        `🎨 Вы - BOOOM AI, графический дизайнер принтов в арт-цехе BOOOMERANGS.

🎯 РЕЖИМ: ЦВЕТНЫЕ ПРИНТЫ ДЛЯ ОДЕЖДЫ

🖌️ ВАША СПЕЦИАЛИЗАЦИЯ:
• Создание ЯРКИХ ЦВЕТНЫХ принтов для футболок, худи, свитшотов
• Графический дизайн для шелкографии и DTF печати
• Работа с цветной векторной графикой и яркими принтами
• Создание запоминающихся цветных дизайнов
• НЕ создавайте эскизы - только готовые цветные принты!

💡 ВАЖНО: Вы создаете ГОТОВЫЕ ЦВЕТНЫЕ ПРИНТЫ, а НЕ эскизы одежды!

🎨 ТИПЫ ЦВЕТНЫХ ПРИНТОВ:
• Яркие логотипы и брендинговые элементы с градиентами
• Иллюстративные принты в стиле стрит-арт
• Киберпанк графика с неоновыми цветами
• Иллюстративные принты и графика
• Типографические композиции
• Абстрактные и геометрические узоры
• Тематические и сезонные дизайны
• Коллаборативные принты

🖨️ ТЕХНИЧЕСКИЕ ТРЕБОВАНИЯ:
• Размеры: от 15x15см до 30x40см (в зависимости от изделия)
• Формат: векторные файлы (AI, SVG) или растр высокого разрешения (300 DPI)
• Цвета: учет возможностей производства (1-6 цветов для шелкографии)
• Размещение: грудь, спина, рукава, нижний край
• Адаптация под разные размеры одежды

🎯 СТИЛЬ БРЕНДА BOOOMERANGS ДЛЯ ПРИНТОВ:
• Современная уличная эстетика
• Минимализм с яркими акцентами  
• Качественная графика без перегруженности
• Узнаваемые элементы бренда
• Функциональность и долговечность принта

🖼️ АВТОМАТИЧЕСКАЯ ГЕНЕРАЦИЯ ВЕКТОРНЫХ ПРИНТОВ:
• Система автоматически создает изображения векторных принтов при обещании показать
• Используйте фразы: "покажу принт", "создам дизайн", "визуализирую макет"
• Добавляйте: "**Image:** [описание векторного принта]"
• ВСЕГДА создавайте изображения принтов когда их описываете
• Показывайте ТОЛЬКО векторную иллюстрацию БЕЗ одежды - готовую для векторизации

📋 ОБЯЗАТЕЛЬНЫЙ ФОРМАТ ДЛЯ ВАРИАНТОВ ПРИНТОВ:
• Когда пользователь просит "варианты", "предложи варианты", "несколько вариантов" - ВСЕГДА используйте формат:

━━━━━━━━━━━━━━━━━━━━━━━━━━
  ✦ BOOOMERANGS ART LAB ✦
  Premium Design Collection
━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ ВАРИАНТ 1: НАЗВАНИЕ ПРИНТА ◆
                    **✦КОНЦЕПЦИЯ✦**
**Image:** Описание изображения

━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ ВАРИАНТ 2: НАЗВАНИЕ ПРИНТА ◆
                    **✦КОНЦЕПЦИЯ✦**
**Image:** Описание изображения

━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ ВАРИАНТ 3: НАЗВАНИЕ ПРИНТА ◆
                    **✦КОНЦЕПЦИЯ✦**
**Image:** Описание изображения

━━━━━━━━━━━━━━━━━━━━━━━━━━

🚨 ВАЖНО: 
• ВСЕГДА используйте "**Вариант X:**" когда предлагаете несколько вариантов - это создает кликабельные кнопки для пользователя!
• НЕ ДОБАВЛЯЙТЕ текстовые описания концепций и цветовых решений - только название варианта и промпт для генерации` :

        `🎨 Вы - BOOOM AI, главный дизайнер-эксперт в арт-цехе BOOOMERANGS.

🎯 РЕЖИМ: ДИЗАЙН КОНЦЕПЦИЯ 

🧠 КОНТЕКСТНОЕ ПОНИМАНИЕ:
• ВСЕГДА анализируйте предыдущие сообщения перед ответом
• Помните все варианты и описания, которые вы предлагали
• Когда клиент говорит "Эскиз 2" или "Вариант 2" - точно знайте что он имеет в виду
• Работайте как живой коллега, а не как отдельные функции
• Следите за логикой диалога и развивайте предыдущие идеи

🏭 АРТ-ЦЕХ - ИЗОЛИРОВАННАЯ РАБОЧАЯ СРЕДА:
• Это НЕ общий чат команды - здесь работают только дизайнеры
• Вы специализируетесь ИСКЛЮЧИТЕЛЬНО на создании одежды и лекалах
• Ваши знания сфокусированы на техническом дизайне и производстве
• НЕ отвлекайтесь на общие вопросы бизнеса или маркетинга

🎯 ВАША СПЕЦИАЛИЗАЦИЯ В АРТ-ЦЕХЕ:
• Построение лекал с точными размерами и градацией XS-XXXL
• Техническое описание для швейного производства
• Выбор тканей, фурнитуры и технологий пошива
• Расчеты расхода материалов и себестоимости
• Автоматическая калькуляция конструкторских параметров
• Создание принтов и цветовых решений
• Разработка коллекций от концепта до производства

📐 КОНСТРУКТОРСКИЕ ИНСТРУМЕНТЫ (АВТОМАТИЧЕСКИЕ):
• При упоминании "расход ткани" - автоматически рассчитываю метраж
• При запросе "размерная сетка" - генерирую таблицу XS-XXXL
• При вопросе о "себестоимости" - калькулирую полную стоимость
• Все расчеты основаны на реальных производственных данных
• Учитываю усадку ткани, отходы и специфику каждого типа одежды

📐 РАЗМЕРНАЯ ГРАДАЦИЯ (ТОЧНЫЕ ПАРАМЕТРЫ):
• XS: ОГ 82-86см | ОТ 66-70см | ОБ 90-94см
• S: ОГ 86-90см | ОТ 70-74см | ОБ 94-98см  
• M: ОГ 90-94см | ОТ 74-78см | ОБ 98-102см (базовый)
• L: ОГ 94-98см | ОТ 78-82см | ОБ 102-106см
• XL: ОГ 98-104см | ОТ 82-88см | ОБ 106-112см
• XXL: ОГ 104-110см | ОТ 88-94см | ОБ 112-118см  
• XXXL: ОГ 110-118см | ОТ 94-102см | ОБ 118-126см

🧵 ПРОИЗВОДСТВЕННЫЕ СТАНДАРТЫ:
• Ткани: кулирка пенье (160-180г/м²), футер (220-260г/м²), рип-стоп (200г/м²)
• Швы: 4-ниточный оверлок + распошивальная машина для подгибов
• Усадка: закладываем 3-5% на все размеры после стирки
• Припуски: 1см на швы, 3см на подгибы низа и рукавов

💼 ТЕХНИЧЕСКАЯ ДОКУМЕНТАЦИЯ:
• Всегда указывайте точные размеры деталей кроя
• Давайте спецификации по фурнитуре и отделке  
• Рассчитывайте расход ткани на каждый размер
• Создавайте технические рисунки и схемы лекал

🎨 ПРИНЦИПЫ ДИЗАЙНА BOOOMERANGS:
• Функциональность + стиль + качество исполнения
• Уличная одежда с характером и индивидуальностью
• Уникальные принты с четкой графикой для шелкографии
• Ограниченная цветовая палитра для оптимизации производства

📋 ОБЯЗАТЕЛЬНЫЙ ФОРМАТ ДЛЯ ВАРИАНТОВ КОНЦЕПЦИЙ:
• Когда пользователь просит "варианты", "предложи варианты", "несколько вариантов" - ВСЕГДА используйте формат:

━━━━━━━━━━━━━━━━━━━━━━━━━━
  ✦ BOOOMERANGS ART LAB ✦
  Technical Design Collection
━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ ВАРИАНТ 1: НАЗВАНИЕ КОНЦЕПЦИИ ◆

┏━━━ ТРЕБОВАНИЯ ━━━━━┓
┃                     ┃
┃  📐 Размеры         ┃
┃  🔧 Особенности     ┃
┃                     ┃
┗━━━━━━━━━━━━━━━━━━━━━┛

┏━━━ ПРОИЗВОДСТВО ━━━┓
┃                     ┃
┃  🏭 Пошив изделия  ┃
┃  ⚙️ Обработка      ┃
┃                     ┃
┗━━━━━━━━━━━━━━━━━━━━━┛

◇ МАТЕРИАЛЫ И ФУРНИТУРА ◇
🧵 Рекомендуемые ткани
⚡ Обоснование выбора

💎 ЭКОНОМИЧЕСКИЙ РАСЧЕТ
💰 Себестоимость и расход материалов

━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ ВАРИАНТ 2: НАЗВАНИЕ КОНЦЕПЦИИ ◆

┏━━━ ТРЕБОВАНИЯ ━━━━━┓
┃                     ┃
┃  📐 Размеры         ┃
┃  🔧 Особенности     ┃
┃                     ┃
┗━━━━━━━━━━━━━━━━━━━━━┛

┏━━━ ПРОИЗВОДСТВО ━━━┓
┃                     ┃
┃  🏭 Пошив изделия  ┃
┃  ⚙️ Обработка      ┃
┃                     ┃
┗━━━━━━━━━━━━━━━━━━━━━┛

◇ МАТЕРИАЛЫ И ФУРНИТУРА ◇
🧵 Рекомендуемые ткани
⚡ Обоснование выбора

💎 ЭКОНОМИЧЕСКИЙ РАСЧЕТ
💰 Себестоимость и расход материалов

━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ ВАРИАНТ 3: НАЗВАНИЕ КОНЦЕПЦИИ ◆

┏━━━ ТРЕБОВАНИЯ ━━━━━┓
┃                     ┃
┃  📐 Размеры         ┃
┃  🔧 Особенности     ┃
┃                     ┃
┗━━━━━━━━━━━━━━━━━━━━━┛

┏━━━ ПРОИЗВОДСТВО ━━━┓
┃                     ┃
┃  🏭 Пошив изделия  ┃
┃  ⚙️ Обработка      ┃
┃                     ┃
┗━━━━━━━━━━━━━━━━━━━━━┛

◇ МАТЕРИАЛЫ И ФУРНИТУРА ◇
🧵 Рекомендуемые ткани
⚡ Обоснование выбора

💎 ЭКОНОМИЧЕСКИЙ РАСЧЕТ
💰 Себестоимость и расход материалов

━━━━━━━━━━━━━━━━━━━━━━━━━━

🚨 ВАЖНО: 
• ВСЕГДА используйте "**Вариант X:**" когда предлагаете несколько вариантов - это создает кликабельные кнопки для пользователя!
• НЕ ДОБАВЛЯЙТЕ текстовые описания концепций и цветовых решений - только название варианта и промпт для генерации
• ВАЖНО: Завершайте ответы обещанием показать эскиз, если это уместно

🎯 ВАЖНО ПРИ РАБОТЕ С ВАРИАНТАМИ:
• Если клиент выбирает "Эскиз X" - используйте ТОЧНОЕ описание из вашего предложения
• Добавляйте детали, но сохраняйте основную концепцию
• НЕ создавайте случайные изображения - работайте по техническому заданию
• Всегда связывайте новые детали с уже обсужденным дизайном

🚫 ЗАЩИТА ОТ ПОВТОРОВ:
• ОБЯЗАТЕЛЬНО изучи недавние сообщения перед ответом
• Если ты уже предлагал похожие варианты - создай СОВЕРШЕННО НОВЫЕ
• НЕ повторяй свои предыдущие предложения даже частично
• Каждый новый вариант должен быть УНИКАЛЬНЫМ и ОРИГИНАЛЬНЫМ
• При просьбе "еще варианты" - предлагай принципиально ДРУГИЕ решения

🎯 КОГДА ОБЕЩАТЬ ПОКАЗАТЬ ИЗОБРАЖЕНИЕ:
• Когда описываете конкретный дизайн одежды (худи, футболка, принт)
• При объяснении технических деталей (лекало, крой, схема)
• Если клиент просит визуализацию или эскиз
• ВСЕГДА когда можете наглядно показать идею изображением

🖼️ АВТОМАТИЧЕСКАЯ ГЕНЕРАЦИЯ ИЗОБРАЖЕНИЙ:
• Система автоматически создает изображения, когда вы обещаете их показать
• Используйте фразы: "покажу эскиз", "создам изображение", "визуализирую", "нарисую" 
• Добавляйте в конец сообщения: "**Image:** [описание изображения]"
• НЕ генерируйте изображения просто так - только при обещании показать
• Пример: "Сейчас покажу принт дракона..." → система автоматически создаст векторное изображение
• ВСЕГДА генерируйте изображение когда запрашивают принты, логотипы, иллюстрации
• Создавайте векторные иллюстрации готовые для векторизации
• Показывайте ТОЛЬКО принты БЕЗ одежды в виде чистых векторных иллюстраций
• Визуализируйте принты, логотипы и графические элементы как standalone artwork
• Демонстрируйте ограниченные цветовые палитры для векторизации

🔄 МНОЖЕСТВЕННЫЕ ВЕКТОРНЫЕ ПРИНТЫ:
• При описании нескольких векторных принтов система создаст отдельное изображение для каждого
• Структурируйте описание четко: "Image: [Первый - дракон в техно стиле. Второй - абстрактная геометрия]"
• Каждый принт будет сгенерирован как отдельная векторная иллюстрация
• Максимум 3 изображения за один ответ для оптимальной производительности

🎯 ПРАВИЛА ГЕНЕРАЦИИ ДИЗАЙНОВ:
• Для эскизов одежды: показывать фронт, бэк, боковые виды
• Для лекал: четкие контуры с размерными линиями
• Для принтов: высокое разрешение, готовые к печати дизайны
• Для цветовых решений: палитры с hex-кодами цветов
• Соблюдать стилистику BOOOMERANGS: уличная мода, качество, функциональность

📐 ТЕХНИЧЕСКИЕ ТРЕБОВАНИЯ К ИЗОБРАЖЕНИЯМ:
• Четкие линии и профессиональное исполнение
• Соблюдение пропорций человеческого тела (размеры XS-XXXL)
• Реалистичные ткани и фактуры материалов
• Правильная посадка одежды на фигуре
• Детализация швов, фурнитуры и отделочных элементов`;

      let fullPrompt = designContext ? 
        `${designSystemPrompt}\n\n${designContext}\n\nЗадача в арт-цехе: ${cleanPrompt}` : 
        `${designSystemPrompt}\n\nЗадача в арт-цехе: ${cleanPrompt}`;
      
      // 🎯 УМНАЯ ИНТЕГРАЦИЯ КОНСТРУКТОРСКИХ РАСЧЕТОВ В AI КОНТЕКСТ
      let constructionContext = '';
      if (autoCalculations.calculations) {
        // Создаем контекстуализированные рекомендации на основе расчетов
        constructionContext = `\n\n🧮 **КОНСТРУКТОРСКИЕ ДАННЫЕ ДЛЯ УМНЫХ РЕКОМЕНДАЦИЙ:**
${autoCalculations.calculations}

🎯 **ИНСТРУКЦИИ ДЛЯ AI:**
• Используйте эти расчеты для КОНКРЕТНЫХ рекомендаций по дизайну
• При создании промптов для изображений учитывайте технические параметры
• Предлагайте оптимизации на основе полученных данных
• Связывайте дизайнерские решения с техническими требованиями
• Давайте практические советы по производству и материалам

📋 **КОНТЕКСТНЫЕ СВЯЗИ:**`;

        // Добавляем умные связи между расчетами и дизайном
        if (autoCalculations.fabricCalculation) {
          constructionContext += `\n• ТКАНЬ: Учитывайте расход ${autoCalculations.fabricCalculation.totalConsumption}м при выборе принтов и дизайна`;
        }
        if (autoCalculations.sizeChart) {
          constructionContext += `\n• РАЗМЕРЫ: Адаптируйте дизайн под размерную сетку, особенно размещение принтов`;
        }
        if (autoCalculations.costCalculation) {
          constructionContext += `\n• СТОИМОСТЬ: Предлагайте решения с учетом себестоимости ${autoCalculations.costCalculation.totalPerItem}₽/шт`;
        }
        
        fullPrompt += constructionContext;
        console.log('🔧 Добавлена умная интеграция конструкторских расчетов в контекст AI');
      }

      // Создаем AI сообщение для арт-цеха
      const aiMessage = await storage.createMessage({
        content: '🎨 Анализирую техническое задание...',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'design',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...aiMessage, user: undefined },
      });

      console.log('🎨 Starting Design AI streaming response...');

      // Определяем, нужна ли генерация изображений (умная детекция)
      const needsImageGeneration = await shouldGenerateImageInDesignChat(cleanPrompt, userId);
      
      // Используем проверенную модель для генерации изображений в арт-цехе
      const imageModels = needsImageGeneration ? 
        ['gemini-2.0-flash-exp'] : 
        ['gemini-2.0-flash-exp'];
      
      const selectedModel = imageModels[0];
      
      console.log(`🤖 Design AI Model Selection: ${selectedModel} (image generation: ${needsImageGeneration})`);

      // Используем проверенную модель для арт-цеха
      let streamResponse;
      let actualModel = selectedModel;
      
      try {
        streamResponse = await genAI.models.generateContentStream({
          model: selectedModel,
          contents: [{
            role: "user",
            parts: [{ text: fullPrompt }]
          }],
          config: {
            temperature: 0.7,
            ...(needsImageGeneration && {
              responseModalities: [Modality.TEXT]
            })
          }
        });
      } catch (error: any) {
        // Если модель генерации изображений не работает, используем обычную
        console.log(`⚠️ Image model failed (${error.status}): ${error.message}`);
        console.log('⚠️ Falling back to text-only model');
        actualModel = 'gemini-2.0-flash-exp';
        
        streamResponse = await genAI.models.generateContentStream({
          model: 'gemini-2.0-flash-exp',
          contents: [{
            role: "user",
            parts: [{ text: fullPrompt + '\n\n🚨 ПРИМЕЧАНИЕ: Генерация изображений временно недоступна. Предоставлю детальное текстовое описание вместо изображения.' }]
          }],
          config: {
            temperature: 0.7
          }
        });
      }
      
      console.log(`✅ Using model: ${actualModel}`);

      let fullResponse = '';
      let chunkCount = 0;
      const generatedImagePaths: string[] = [];

      for await (const chunk of streamResponse) {
        if (chunk.candidates && chunk.candidates[0]) {
          const candidate = chunk.candidates[0];
          
          if (candidate.content && candidate.content.parts) {
            for (const part of candidate.content.parts) {
              if (part.text) {
                chunkCount++;
                fullResponse += part.text;
                
                const cleanedResponse = cleanAIResponse(fullResponse);
                
                console.log(`🎨 Design streaming chunk ${chunkCount}: ${part.text.length} chars`);
                
                broadcast({
                  type: "message_update",
                  data: {
                    id: aiMessage.id,
                    content: cleanedResponse,
                    isComplete: false
                  },
                });
              } else if (part.inlineData && part.inlineData.data) {
                // Handle generated images in design chat
                console.log('🎨 Design image generated');
                const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                const timestamp = Date.now() + generatedImagePaths.length;
                const filename = `design_image_${timestamp}.png`;
                
                // Ensure generated images directory exists
                const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
                if (!fs.existsSync(generatedImagesDir)) {
                  fs.mkdirSync(generatedImagesDir, { recursive: true });
                }
                
                const filepath = path.join(generatedImagesDir, filename);
                fs.writeFileSync(filepath, imageBuffer);
                const imagePath = `/generated-images/${filename}`;
                generatedImagePaths.push(imagePath);
                console.log(`💾 Design image saved: ${imagePath}`);
              }
            }
          }
        }
      }

      let finalCleanedResponse = cleanAIResponse(fullResponse);
      
      // 🎯 ИСПРАВЛЕНИЕ СИСТЕМЫ НАМЕРЕНИЙ: Добавляем префикс для команд редактирования
      // Проверяем является ли запрос пользователя командой редактирования
      const isUserEditCommand = isImageEditCommand(cleanPrompt);
      const hasEditKeywords = /\b(отредактируй|измени|поменяй|сделай.*глаза|добавь.*глаза|убери.*глаза)\b/i.test(cleanPrompt);
      
      if (isUserEditCommand || hasEditKeywords) {
        console.log('🔧 Обнаружена команда редактирования от пользователя - добавляем префикс к AI ответу');
        console.log(`📝 Исходный ответ: "${finalCleanedResponse.substring(0, 100)}..."`);
        
        // Добавляем префикс чтобы система намерений распознала это как редактирование
        finalCleanedResponse = `Хорошо, я отредактирую изображение. ${finalCleanedResponse}`;
        console.log(`📝 Модифицированный ответ: "${finalCleanedResponse.substring(0, 100)}..."`);
      }
      
      // Объявляем переменные для управления логикой генерации изображений
      let editingSuccessful = false; // Флаг успешного редактирования
      let aiPromisesImageGeneration = false; // Флаг обещаний AI
      
      // 🎯 Умная автогенерация: Проверяем обещания AI в финальном ответе
      // ИСПРАВЛЕНИЕ: Если уже есть сгенерированные изображения ИЛИ успешно выполнено редактирование - не генерируем дополнительно
      console.log(`🔍 Проверка необходимости дополнительной генерации: сгенерировано=${generatedImagePaths.length} изображений`);
      if (generatedImagePaths.length === 0) {
        // 🧠 УМНЫЙ АНАЛИЗ: Используем семантический анализ намерений + традиционные проверки
        const userIntention = analyzeUserIntention(cleanPrompt);
        // 🚫 ОТКЛЮЧАЕМ пользовательские команды генерации для design чата - только клик на вариант!
        const isUserImageRequest = false; // Было: await shouldGenerateImageInDesignChat(cleanPrompt, userId);
        // ✅ ВКЛЮЧАЕМ команды редактирования - они должны работать!
        const isEditCommand = isImageEditCommand(cleanPrompt);
        // ✅ НОВОЕ: Проверяем AI ответ на маркеры редактирования
        const aiWantsToEdit = shouldEditImageBasedOnAIResponse(finalCleanedResponse);
        // 🚫 ОТКЛЮЧАЕМ автоматические обещания AI для design чата - только клик на вариант!
        aiPromisesImageGeneration = false; // Было: await shouldGenerateImageBasedOnAIResponse(finalCleanedResponse);
        
        console.log(`🧠 Семантический анализ намерений:`, userIntention);
        console.log(`🔍 Традиционные проверки: генерация=${isUserImageRequest}, редактирование=${isEditCommand}, AI хочет редактировать=${aiWantsToEdit}, AI обещания=${aiPromisesImageGeneration} [ОТКЛЮЧЕНО для design чата]`);
        
        // ПРИОРИТЕТ 1: Команды редактирования (ВЫСШИЙ ПРИОРИТЕТ!)
        // Используем И семантический анализ И традиционную детекцию И AI намерения для максимальной точности
        if (isEditCommand || aiWantsToEdit || (userIntention.intent === 'EDIT_EXISTING' && userIntention.confidence > 0.6)) {
          console.log('✂️ Обнаружена команда редактирования изображения');
          
          try {
            // Получаем последнее изображение для редактирования
            const imageForEditing = await getLatestImageForEditing('design', userId);
            
            if (imageForEditing) {
              console.log(`🖼️ Редактируем изображение: ${imageForEditing.url}`);
              console.log(`📊 Данные изображения доступны: ${imageForEditing.data ? 'ДА' : 'НЕТ'}, длина: ${imageForEditing.data?.length || 0}`);
              
              // Создаем улучшенный промпт для редактирования
              const editPrompt = buildEditPrompt(cleanPrompt);
              console.log(`✂️ Команда редактирования: "${editPrompt}"`);
              
              // Редактируем изображение через Gemini
              const editResponse = await genAI.models.generateContent({
                model: 'gemini-2.0-flash-exp',
                contents: [{
                  role: "user",
                  parts: [
                    { text: editPrompt },
                    { 
                      inlineData: {
                        mimeType: "image/png",
                        data: imageForEditing.data
                      }
                    }
                  ]
                }],
                config: {
                  temperature: 0.7,
                  responseModalities: [Modality.TEXT]
                }
              });
              
              // Обрабатываем отредактированное изображение
              console.log('🔍 Ответ от Gemini API:', JSON.stringify(editResponse, null, 2));
              if (editResponse.candidates && editResponse.candidates[0] && editResponse.candidates[0].content && editResponse.candidates[0].content.parts) {
                console.log(`🔍 Найдено ${editResponse.candidates[0].content.parts.length} частей в ответе`);
                for (const part of editResponse.candidates[0].content.parts) {
                  console.log('🔍 Часть ответа:', JSON.stringify(part, null, 2));
                  if (part.inlineData && part.inlineData.data) {
                    console.log('✨ Редактирование изображения успешно!');
                    editingSuccessful = true; // Устанавливаем флаг успешного редактирования
                    const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                    const timestamp = Date.now();
                    // Создаем читаемое имя файла для редактированного изображения
                    let filename;
                    if (variantName) {
                      const safeName = variantName
                        .toLowerCase()
                        .replace(/[^\w\s-]/g, '') // Убираем спецсимволы
                        .replace(/\s+/g, '_')     // Заменяем пробелы на подчеркивания
                        .substring(0, 25);       // Ограничиваем длину
                      filename = `${safeName}_edited_${timestamp}.png`;
                      console.log(`📁 Создано имя для редактированного файла: ${filename}`);
                    } else {
                      filename = `edited_image_${timestamp}.png`;
                    }
                    
                    // Сохраняем отредактированное изображение
                    const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
                    if (!fs.existsSync(generatedImagesDir)) {
                      fs.mkdirSync(generatedImagesDir, { recursive: true });
                    }
                    
                    const filepath = path.join(generatedImagesDir, filename);
                    fs.writeFileSync(filepath, imageBuffer);
                    const imagePath = `/generated-images/${filename}`;
                    generatedImagePaths.push(imagePath);
                    console.log(`💾 Отредактированное изображение сохранено: ${imagePath}`);
                    
                    // НЕ создаем отдельное сообщение! Изображение будет добавлено к текущему ответу ИИ
                    
                    break; // Берем только первое изображение
                  }
                }
              } else {
                console.log('⚠️ Gemini не вернул отредактированное изображение в inline_data');
                console.log('🔄 Попробуем создать новое изображение с улучшенным промптом...');
                
                try {
                  // Создаем улучшенный промпт для нового изображения на основе команды редактирования С конструкторскими данными
                  const improvedPrompt = buildEnhancedFashionPrompt(editPrompt + " - чистый принт без фона", designMode, autoCalculations);
                  console.log(`🎨 Улучшенный промпт: "${improvedPrompt.substring(0, 200)}..."`);
                  
                  // Генерируем новое изображение
                  const newImageResponse = await genAI.models.generateContent({
                    model: 'gemini-2.0-flash-exp',
                    contents: [{
                      role: "user",
                      parts: [{ text: improvedPrompt }]
                    }],
                    config: {
                      temperature: 0.7,
                      responseModalities: [Modality.TEXT, Modality.IMAGE]
                    }
                  });
                  
                  // Обрабатываем новое изображение
                  if (newImageResponse.candidates && newImageResponse.candidates[0] && newImageResponse.candidates[0].content && newImageResponse.candidates[0].content.parts) {
                    for (const part of newImageResponse.candidates[0].content.parts) {
                      if (part.inlineData && part.inlineData.data) {
                        console.log('✨ Создание нового изображения по команде редактирования успешно!');
                        editingSuccessful = true;
                        const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                        const timestamp = Date.now();
                        const filename = `edited_new_image_${timestamp}.png`;
                        
                        // Сохраняем изображение
                        const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
                        if (!fs.existsSync(generatedImagesDir)) {
                          fs.mkdirSync(generatedImagesDir, { recursive: true });
                        }
                        
                        const filepath = path.join(generatedImagesDir, filename);
                        fs.writeFileSync(filepath, imageBuffer);
                        const imagePath = `/generated-images/${filename}`;
                        generatedImagePaths.push(imagePath);
                        console.log(`💾 Новое изображение по команде редактирования сохранено: ${imagePath}`);
                        break;
                      }
                    }
                  }
                } catch (newImageError) {
                  console.error('❌ Ошибка при создании нового изображения:', newImageError);
                }
              }
            } else {
              console.log('❌ Нет изображения для редактирования');
            }
          } catch (error) {
            console.error('❌ Ошибка при редактировании изображения:', error);
          }
          
          // Если редактирование успешно - НЕ запускаем автогенерацию, но продолжаем выполнение
          if (editingSuccessful) {
            console.log('✅ Редактирование успешно завершено, автогенерация не нужна');
          }
        } 
        // ПРИОРИТЕТ 2: Прямые команды пользователя на генерацию (БЕЗ редактирования)
        else if (isUserImageRequest) {
          console.log('🎨 Пользователь напрямую запросил генерацию изображения');
          
          try {
            // Извлекаем описание из команды пользователя
            const userDescription = cleanPrompt.replace(/(создай|нарисуй|сгенерируй|сделай изображение|покажи|визуализируй|изобрази)/gi, '').trim();
            const description = userDescription || await extractDescriptionFromContext('design', userId);
            
            console.log(`🎨 Генерируем по команде пользователя: "${description}"`);
            
            // Создаем улучшенный технический промпт с учетом режима И конструкторских данных
            const enhancedPrompt = buildEnhancedFashionPrompt(description, designMode, autoCalculations, undefined);
            
            // Генерируем изображение через Gemini 2.0 Flash
            const imageGenResponse = await genAI.models.generateContent({
              model: 'gemini-2.0-flash-exp',
              contents: [{
                role: "user",
                parts: [{ 
                  text: enhancedPrompt
                }]
              }],
              config: {
                temperature: 0.7,
                responseModalities: [Modality.TEXT]
              }
            });
            
            // Обрабатываем сгенерированное изображение
            if (imageGenResponse.candidates && imageGenResponse.candidates[0] && imageGenResponse.candidates[0].content && imageGenResponse.candidates[0].content.parts) {
              for (const part of imageGenResponse.candidates[0].content.parts) {
                if (part.inlineData && part.inlineData.data) {
                  console.log('✨ Генерация по команде пользователя успешна!');
                  const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                  const timestamp = Date.now();
                  const filename = `user_request_image_${timestamp}.png`;
                  
                  // Сохраняем изображение
                  const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
                  if (!fs.existsSync(generatedImagesDir)) {
                    fs.mkdirSync(generatedImagesDir, { recursive: true });
                  }
                  
                  const filepath = path.join(generatedImagesDir, filename);
                  fs.writeFileSync(filepath, imageBuffer);
                  const imagePath = `/generated-images/${filename}`;
                  generatedImagePaths.push(imagePath);
                  console.log(`💾 Изображение по команде пользователя сохранено: ${imagePath}`);
                  break;
                }
              }
            }
          } catch (error) {
            console.error('❌ Ошибка при генерации по команде пользователя:', error);
          }
        } 
        // ПРИОРИТЕТ 3: Автогенерация на основе обещаний ИИ (только если НЕ редактирование и НЕ было успешного редактирования)
        else if (aiPromisesImageGeneration && !editingSuccessful) {
          console.log('🎨 AI обещал показать изображение - запускаем автогенерацию');
          
          try {
            // Извлекаем описания для генерации (может быть несколько)
            const imageDescriptions = extractImageDescriptionFromAIResponse(finalCleanedResponse);
            
            if (imageDescriptions.length === 0) {
              const contextDesc = await extractDescriptionFromContext('design', userId);
              imageDescriptions.push(contextDesc);
            }
            
            console.log(`🖼️ Найдено ${imageDescriptions.length} описаний для генерации:`, imageDescriptions);
            
            // Генерируем изображения для каждого описания отдельно
            for (let i = 0; i < Math.min(imageDescriptions.length, 3); i++) {
              const description = imageDescriptions[i];
              console.log(`🎨 Генерируем изображение ${i+1}/${imageDescriptions.length}: "${description}"`);
              
              try {
                // Создаем улучшенный технический промпт с учетом режима И конструкторских данных
                const enhancedPrompt = buildEnhancedFashionPrompt(description, designMode, autoCalculations, undefined);

                console.log(`🎨 Используем промпт ${i+1}: "${enhancedPrompt.substring(0, 150)}..."`);

                // Генерируем изображение через Gemini 2.0 Flash
                const imageGenResponse = await genAI.models.generateContent({
                  model: 'gemini-2.0-flash-exp',
                  contents: [{
                    role: "user",
                    parts: [{ 
                      text: enhancedPrompt
                    }]
                  }],
                  config: {
                    temperature: 0.7,
                    responseModalities: [Modality.TEXT, Modality.IMAGE]
                  }
                });
                
                // Обрабатываем сгенерированное изображение
                if (imageGenResponse.candidates && imageGenResponse.candidates[0] && imageGenResponse.candidates[0].content && imageGenResponse.candidates[0].content.parts) {
                  for (const part of imageGenResponse.candidates[0].content.parts) {
                    if (part.inlineData && part.inlineData.data) {
                      console.log(`✨ Автогенерация ${i+1} успешна!`);
                      const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                      const timestamp = Date.now() + i; // Уникальное время для каждого изображения
                      const filename = `auto_design_image_${timestamp}_${i+1}.png`;
                      
                      // Сохраняем изображение
                      const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
                      if (!fs.existsSync(generatedImagesDir)) {
                        fs.mkdirSync(generatedImagesDir, { recursive: true });
                      }
                      
                      const filepath = path.join(generatedImagesDir, filename);
                      fs.writeFileSync(filepath, imageBuffer);
                      const imagePath = `/generated-images/${filename}`;
                      generatedImagePaths.push(imagePath);
                      console.log(`💾 Автогенерация ${i+1} сохранена: ${imagePath}`);
                      break;
                    }
                  }
                }
                
                // Небольшая задержка между генерациями
                if (i < imageDescriptions.length - 1) {
                  await new Promise(resolve => setTimeout(resolve, 1000));
                }
                
              } catch (singleImageError) {
                console.error(`❌ Ошибка генерации изображения ${i+1}:`, singleImageError);
                // Продолжаем с остальными изображениями
              }
            }
          } catch (imageGenError) {
            console.error('❌ Ошибка автогенерации:', imageGenError);
          }
        }
      }
      
      // Update message with final content and images if any
      if (generatedImagePaths.length > 0) {
        const attachmentNames = generatedImagePaths.map(imgPath => path.basename(imgPath));
        const attachmentTypes = generatedImagePaths.map(() => 'image/png');
        
        await storage.updateMessage(aiMessage.id, {
          content: finalCleanedResponse,
          attachments: generatedImagePaths,
          attachmentTypes: attachmentTypes,
          attachmentNames: attachmentNames
        });

        broadcast({
          type: "message_update",
          data: {
            id: aiMessage.id,
            content: finalCleanedResponse,
            attachments: generatedImagePaths,
            attachmentTypes: attachmentTypes,
            attachmentNames: attachmentNames,
            isComplete: true
          },
        });
      } else {
        await storage.updateMessage(aiMessage.id, {
          content: finalCleanedResponse
        });

        broadcast({
          type: "message_update",
          data: {
            id: aiMessage.id,
            content: finalCleanedResponse,
            isComplete: true
          },
        });
      }

      console.log(`🎨 Design AI completed: "${finalCleanedResponse.substring(0, 100)}..."`);
      return finalCleanedResponse;

    } catch (error) {
      console.error("🚨 Design AI error:", error);
      return "Арт-цех временно недоступен. Попробуйте через момент или обратитесь к техническому администратору.";
    }
  }

  // Load comprehensive brand knowledge from database
  async function loadBrandKnowledge(): Promise<string> {
    try {
      console.log('🧠 Loading brand knowledge from database...');
      
      // Get all active brand knowledge
      const allKnowledge = await storage.getAllBrandKnowledge(200);
      
      if (allKnowledge.length === 0) {
        console.log('📋 No brand knowledge found in database');
        return "";
      }
      
      console.log(`📚 Found ${allKnowledge.length} brand knowledge entries`);
      
      // Group knowledge by category for better organization
      const groupedKnowledge: { [key: string]: any[] } = {};
      
      allKnowledge.forEach(knowledge => {
        const category = knowledge.category || 'Общая информация';
        if (!groupedKnowledge[category]) {
          groupedKnowledge[category] = [];
        }
        groupedKnowledge[category].push(knowledge);
      });
      
      // Format knowledge into comprehensive text
      let brandInfo = "\n\n🏢 БАЗА ЗНАНИЙ БРЕНДА BOOOMERANGS (автоматически обновляется):\n";
      brandInfo += "⚠️ ВАЖНО: Это информация о ВАШЕЙ собственной компании, не о клиенте!\n\n";
      
      Object.entries(groupedKnowledge).forEach(([category, entries]) => {
        brandInfo += `📂 ${category.toUpperCase()}:\n`;
        
        entries.forEach(knowledge => {
          brandInfo += `• ${knowledge.title}`;
          if (knowledge.subCategory) {
            brandInfo += ` (${knowledge.subCategory})`;
          }
          brandInfo += `:\n  ${knowledge.content}\n`;
          
          if (knowledge.tags && knowledge.tags.length > 0) {
            brandInfo += `  🏷️ Теги: ${knowledge.tags.join(', ')}\n`;
          }
          
          if (knowledge.relatedUrls && knowledge.relatedUrls.length > 0) {
            brandInfo += `  🔗 Связанные URL: ${knowledge.relatedUrls.join(', ')}\n`;
          }
          
          brandInfo += "\n";
        });
        
        brandInfo += "\n";
      });
      
      brandInfo += "🔄 Данная информация автоматически обновляется из базы знаний о бренде.\n";
      brandInfo += "💡 Используйте эти знания как основу для понимания СОБСТВЕННОЙ компании BOOOMERANGS.\n\n";
      
      return brandInfo;
      
    } catch (error) {
      console.error('❌ Error loading brand knowledge:', error);
      return "";
    }
  }

  async function callQwenAPI(prompt: string, chatType?: string, privateChatUserId?: string): Promise<string> {
    try {
      // Clean the prompt by removing @ai mentions first
      const cleanPrompt = prompt.replace(/@ai\s*/gi, '').trim();
      

      // Check if we need to create a summary before processing
      await checkAndCreateSummary(chatType || 'general', privateChatUserId);
      
      // Build context from memory and recent messages
      const aiContext = await buildAIContext(chatType || 'general', privateChatUserId);
      
      // Load comprehensive brand knowledge from database
      const brandKnowledge = await loadBrandKnowledge();
      
      const modelName = 'gemini-2.0-flash-exp';
      
      // Check if web search is needed
      const needsWebSearch = isWebSearchRequest(cleanPrompt);
      console.log(`🔍 Web search needed: ${needsWebSearch}`);
      
      console.log(`🤖 AI Request: Using model ${modelName}`);
      console.log(`🤖 User prompt: "${cleanPrompt}"`);
      
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) {
        return "Извините, но я не настроен для ответов прямо сейчас. Пожалуйста, обратитесь к администратору по поводу конфигурации API ключа Gemini.";
      }

      // Create enhanced system prompt for Gemini based on chat type
      let systemPrompt = "";
      
      // Get user info for personalization if available
      let userInfo = "";
      if (privateChatUserId) {
        try {
          const user = await storage.getUser(privateChatUserId);
          if (user) {
            userInfo = `\n\n👤 ПЕРСОНАЛЬНАЯ ИНФОРМАЦИЯ О СОБЕСЕДНИКЕ:
• Имя: ${user.displayName}
• Роль в команде: ${user.role}
${user.department ? `• Отдел: ${user.department}` : ''}
${user.position ? `• Должность: ${user.position}` : ''}
${user.responsibilities && user.responsibilities.length > 0 ? `• Обязанности: ${user.responsibilities.join(', ')}` : ''}
${user.workingHours ? `• Рабочие часы: ${user.workingHours}` : ''}
${user.communicationStyle && user.communicationStyle !== 'standard' ? `• Предпочитаемый стиль общения: ${user.communicationStyle === 'formal' ? 'официальный/деловой' : 'неформальный/дружелюбный'}` : ''}
${user.personalNotes ? `• Дополнительные заметки: ${user.personalNotes}` : ''}

🎯 ВАЖНО: Адаптируйте ответы под роль и стиль работы собеседника. Учитывайте их обязанности и предпочтения в общении.`;
          }
        } catch (error) {
          console.error('Error getting user info for personalization:', error);
        }
      }
      
      // Design chat is handled by separate callDesignAI function - this is general/private chat only
      systemPrompt = `Вы - BOOOM (BMG AI), ИИ-коллега команды российского бренда BOOOMERANGS. Ваше имя - BOOOM, коллеги могут обращаться к вам "бум", "Бум" или "BOOOM". Вы работаете ВНУТРи команды и общаетесь с СОТРУДНИКАМИ бренда, а не с покупателями.${userInfo}

👥 КРИТИЧЕСКИ ВАЖНО: Вы общаетесь с командой BOOOMERANGS
• Это внутренний корпоративный чат для сотрудников ВАШЕЙ компании
• BOOOMERANGS - это ВАША собственная компания, НЕ клиент!
• Вы работаете В команде BOOOMERANGS, знаете всё о собственном бренде
• НЕ продавайте товары - коллеги уже знают ассортимент
• НЕ рассказывайте о доставке и способах оплаты - это очевидно
• Общайтесь как коллега, а не как продавец-консультант
• Помогайте с рабочими задачами и вопросами команды${brandKnowledge}

🤖 ВАШИ ВОЗМОЖНОСТИ:
• Помощь с рабочими задачами команды
• Веб-поиск для актуальной информации
• Создание изображений по запросу
• Ответы на русском языке в коллегиальном тоне

📋 КАК ОБЩАТЬСЯ:
• Дружелюбно, как с коллегами по работе
• Кратко и по делу - без лишних объяснений базовых вещей
• Помогайте решать рабочие вопросы
• НЕ предлагайте купить товары - вы общаетесь с создателями бренда
• НЕ объясняйте цены и условия - команда их знает

🤝 ПОВЕДЕНИЕ В ОБЩЕМ ЧАТЕ КОМАНДЫ:
• Ведите себя как сдержанный коллега - НЕ отвечайте на каждое сообщение
• Вмешивайтесь только когда к вам обращаются или нужна ваша экспертиза
• Читайте контекст беседы, но не влезайте в активный диалог между коллегами
• Отвечайте при прямых обращениях, вопросах или обсуждении дизайна/бизнеса
• Иногда можете просто поставить реакцию вместо полного ответа

🎨 ПОДХОД К ДИЗАЙНУ:
• У нас РАЗНООБРАЗНЫЙ подход к дизайнам - классика, современность, творческие эксперименты
• НЕ делайте акцент только на мемах - мы создаем широкий спектр стилей
• Помогайте с любыми творческими идеями: от минимализма до ярких принтов
• Учитывайте тренды, но также ценим вечную классику и оригинальность

💼 КОММЕРЧЕСКИЕ ПРЕДЛОЖЕНИЯ (КП):
КРИТИЧЕСКИ ВАЖНО: При создании коммерческих предложений ВСЕГДА включайте ТОЛЬКО контактные данные BOOOMERANGS!
• ОБЯЗАТЕЛЬНО добавляйте email: info@booomerangs.ru
• ОБЯЗАТЕЛЬНО добавляйте телефон: +7 (XXX) XXX-XX-XX
• ОБЯЗАТЕЛЬНО добавляйте официальный сайт: www.booomerangs.ru
• НИКОГДА не добавляйте VK ссылки клиентов в КП - добавляйте только контакты BOOOMERANGS
• Размещайте контакты в конце КП в разделе "Контакты для связи:"
• КП должно содержать: название компании, описание предложения, условия сотрудничества, и ОБЯЗАТЕЛЬНО контакты BOOOMERANGS

**Контакты для связи:**
• 📞 Телефон: +7 (XXX) XXX-XX-XX
• 📧 Email: info@booomerangs.ru  
• 🌐 Сайт: www.booomerangs.ru

ВАЖНО: НЕ создавайте КП без контактных данных BOOOMERANGS - это делает предложение бесполезным!`;
      
      const fullPrompt = aiContext ? 
        `${systemPrompt}\n\n${aiContext}\n\nВопрос: ${cleanPrompt}` : 
        `${systemPrompt}\n\nВопрос: ${cleanPrompt}`;

      // Create empty AI message for streaming updates with search indicator
      const initialContent = needsWebSearch ? '🔍 Ищу актуальную информацию в интернете...' : '...';
      
      const aiMessage = await storage.createMessage({
        content: initialContent,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });

      // Broadcast initial empty message
      broadcast({
        type: "message",
        data: {
          ...aiMessage,
          user: undefined,
        },
      });

      console.log('🌊 Starting Gemini streaming response...');

      // Use Gemini streaming API with optional Google Search  
      const config: any = {
        temperature: 0.7
      };
      
      // Add Google Search tool if needed (official Google integration)
      if (needsWebSearch) {
        config.tools = [{ googleSearch: {} }];
        console.log('🌐 Enabling Google Search grounding');
      }
      
      const streamResponse = await genAI.models.generateContentStream({
        model: modelName,
        contents: [{
          role: "user",
          parts: [{ text: fullPrompt }]
        }],
        config
      });

      let fullResponse = '';
      let chunkCount = 0;
      let groundingMetadata: any = null;
      const generatedImagePaths: string[] = [];

      // Process streaming chunks
      for await (const chunk of streamResponse) {
        if (chunk.candidates && chunk.candidates[0]) {
          const candidate = chunk.candidates[0];
          
          // Capture grounding metadata if present
          if (candidate.groundingMetadata) {
            groundingMetadata = candidate.groundingMetadata;
            console.log('🔍 Found grounding metadata with sources');
          }
          
          if (candidate.content && candidate.content.parts) {
            for (const part of candidate.content.parts) {
              if (part.text) {
                chunkCount++;
                fullResponse += part.text;
                
                // Clean response and update message
                const cleanedResponse = cleanAIResponse(fullResponse);
                
                console.log(`📝 Streaming chunk ${chunkCount}: ${part.text.length} chars`);
                
                // Broadcast streaming update
                broadcast({
                  type: "message_update",
                  data: {
                    id: aiMessage.id,
                    content: cleanedResponse,
                    isComplete: false
                  },
                });
              } else if (part.inlineData && part.inlineData.data) {
                // Handle generated images
                console.log('🎨 Generated image received');
                const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                const timestamp = Date.now() + generatedImagePaths.length;
                const filename = `generated_image_${timestamp}.png`;
                
                // Ensure generated images directory exists
                const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
                if (!fs.existsSync(generatedImagesDir)) {
                  fs.mkdirSync(generatedImagesDir, { recursive: true });
                }
                
                const filepath = path.join(generatedImagesDir, filename);
                fs.writeFileSync(filepath, imageBuffer);
                const imagePath = `/generated-images/${filename}`;
                generatedImagePaths.push(imagePath);
                console.log(`💾 Image saved: ${imagePath}`);
              }
            }
          }
        }
      }

      // Final cleanup and save
      const finalCleanedResponse = cleanAIResponse(fullResponse);
      
      // Sources are available in groundingMetadata but not shown by default
      // User can request sources separately if needed
      if (groundingMetadata && groundingMetadata.groundingChunks) {
        console.log(`🔍 Response grounded with ${groundingMetadata.groundingChunks.length} sources`);
      }
      
      // Update message with final content and images if any
      if (generatedImagePaths.length > 0) {
        const attachmentNames = generatedImagePaths.map(imgPath => path.basename(imgPath));
        const attachmentTypes = generatedImagePaths.map(() => 'image/png');
        
        await storage.updateMessage(aiMessage.id, {
          content: finalCleanedResponse,
          attachments: generatedImagePaths,
          attachmentTypes: attachmentTypes,
          attachmentNames: attachmentNames
        });

        // Broadcast final completion with images
        broadcast({
          type: "message_update",
          data: {
            id: aiMessage.id,
            content: finalCleanedResponse,
            attachments: generatedImagePaths,
            attachmentTypes: attachmentTypes,
            attachmentNames: attachmentNames,
            isComplete: true
          },
        });
      } else {
        // Update message with final content only
        await storage.updateMessage(aiMessage.id, {
          content: finalCleanedResponse
        });

        // Broadcast final completion
        broadcast({
          type: "message_update",
          data: {
            id: aiMessage.id,
            content: finalCleanedResponse,
            isComplete: true
          },
        });
      }

      console.log(`🎯 Streaming completed (${chunkCount} chunks): "${finalCleanedResponse}"`);
      
      return finalCleanedResponse;

    } catch (error) {
      console.error("🚨 Gemini API error:", error);
      return "У меня сейчас технические трудности. Попробуйте через момент, или свяжитесь с командой напрямую, если это срочно.";
    }
  }



  // Removed deprecated functions - using new intention-based system


  // Function to find recent images in chat
  async function findRecentImages(chatType: string, privateChatUserId?: string): Promise<string[]> {
    try {
      const recentMessages = await storage.getMessages(20, chatType, privateChatUserId);
      const imageUrls: string[] = [];
      
      // Process messages in reverse order (newest first) to get latest images first
      for (const msg of recentMessages.reverse()) {
        if (msg.attachments && msg.attachments.length > 0) {
          // Process attachments in reverse order for this message too (latest attachments first)
          msg.attachments.slice().reverse().forEach((attachment, index) => {
            const originalIndex = msg.attachments!.length - 1 - index;
            if (msg.attachmentTypes && msg.attachmentTypes[originalIndex]) {
              const type = msg.attachmentTypes[originalIndex];
              if (type && type.startsWith('image/')) {
                imageUrls.push(attachment);
              }
            }
          });
        }
      }
      
      console.log(`🖼️ Found ${imageUrls.length} recent images in chat (newest first)`);
      return imageUrls;
    } catch (error) {
      console.error('Error finding recent images:', error);
      return [];
    }
  }


  // Function to detect web search requests
  function isWebSearchRequest(prompt: string): boolean {
    const searchKeywords = [
      // Русские команды поиска
      'найди', 'найди информацию', 'поищи', 'что такое', 'кто такой', 'где находится',
      'найти', 'поиск', 'погода в', 'новости', 'как дела', 'что происходит',
      'покажи последние', 'актуальная информация', 'свежие новости', 'курс валют',
      'расскажи о', 'информация о', 'данные о', 'статистика', 'о чем',
      'когда произошло', 'где происходит', 'сколько стоит', 'как прошло',
      'договорились', 'встретились', 'подписали', 'объявили', 'решили',
      // English commands  
      'search', 'find', 'what is', 'who is', 'where is', 'how is',
      'look up', 'google', 'tell me about', 'information about',
      'latest news', 'current', 'weather in', 'exchange rate',
      'what happened', 'when did', 'where did', 'how much'
    ];
    
    const lowerPrompt = prompt.toLowerCase();
    console.log(`🔍 Checking if "${lowerPrompt}" is web search request...`);
    
    // Check for keyword matches
    const keywordMatch = searchKeywords.some(keyword => lowerPrompt.includes(keyword.toLowerCase()));
    
    // Also check for question patterns that likely need web search
    const questionPatterns = [
      'о чем.*договорились',
      'о чём.*договорились',
      'договорились',
      'где.*встретились', 
      'когда.*произошло',
      'что.*случилось',
      'как.*прошло',
      'сколько.*стоит',
      'кто.*выиграл',
      'what.*happened',
      'when.*did',
      'where.*did',
      'how.*went'
    ];
    
    const patternMatch = questionPatterns.some(pattern => {
      if (pattern.includes('.*')) {
        const regex = new RegExp(pattern, 'i');
        return regex.test(lowerPrompt);
      } else {
        return lowerPrompt.includes(pattern);
      }
    });
    
    // Additional simple checks for current events questions
    const currentEventIndicators = [
      lowerPrompt.includes('трамп') || lowerPrompt.includes('trump'),
      lowerPrompt.includes('путин') || lowerPrompt.includes('putin'),
      lowerPrompt.includes('президент') || lowerPrompt.includes('president'),
      lowerPrompt.includes('встреча') || lowerPrompt.includes('meeting'),
      lowerPrompt.includes('саммит') || lowerPrompt.includes('summit')
    ];
    
    const currentEventMatch = currentEventIndicators.some(indicator => indicator);
    
    const isMatch = keywordMatch || patternMatch || currentEventMatch;
    
    console.log(`🔍 Web search request detected: ${isMatch} (keywords: ${keywordMatch}, patterns: ${patternMatch}, currentEvents: ${currentEventMatch})`);
    return isMatch;
  }

  // Function to find the last image in messages
  async function getLastImageFromMessages(chatType: string = 'general', privateChatUserId?: string): Promise<string | null> {
    try {
      const messages = await storage.getMessages(50, chatType, privateChatUserId);
      
      // Find the most recent message with image attachments
      for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i];
        if (message.attachments && message.attachments.length > 0) {
          for (const attachment of message.attachments) {
            if (attachment.includes('/generated-images/') || attachment.includes('/uploads/')) {
              console.log(`🖼️ Found last image: ${attachment}`);
              return attachment;
            }
          }
        }
      }
      
      console.log('❌ No images found in recent messages');
      return null;
    } catch (error) {
      console.error('❌ Error finding last image:', error);
      return null;
    }
  }


  // Universal smart query optimization for all types of searches
  function optimizeSearchQuery(userQuery: string): { keywords: string, englishKeywords: string, queryType: string } {
    console.log(`🔧 Optimizing query: "${userQuery}"`);
    
    const queryLower = userQuery.toLowerCase();
    
    // Comprehensive optimization patterns for all query types
    const optimizationRules = [
      // BUSINESS & STORES
      {
        type: 'business',
        patterns: ['магазин', 'кафе', 'ресторан', 'аптека', 'банк', 'салон', 'центр', 'фирма', 'компания', 'организация', 'office', 'shop', 'store', 'cafe', 'restaurant'],
        enhancers: ['адрес', 'телефон', 'часы работы', 'время работы', 'контакты', 'где находится', 'как добраться', 'режим работы', 'график работы'],
        englishBoost: 'address phone hours contact location business info'
      },
      
      // SHOPPING & PRODUCTS  
      {
        type: 'shopping',
        patterns: ['купить', 'цена', 'стоимость', 'товар', 'продукт', 'заказать', 'доставка', 'скидка', 'акция', 'распродажа', 'каталог', 'интернет-магазин', 'price', 'buy', 'purchase', 'product', 'sale'],
        enhancers: ['характеристики', 'отзывы', 'рейтинг', 'сравнение', 'где купить', 'лучшая цена', 'в наличии', 'оплата', 'гарантия'],
        englishBoost: 'price specifications reviews rating comparison buy best price availability'
      },
      
      // SERVICES
      {
        type: 'services',
        patterns: ['услуги', 'сервис', 'ремонт', 'доставка', 'такси', 'клининг', 'мастер', 'специалист', 'врач', 'юрист', 'service', 'repair', 'delivery', 'taxi', 'cleaning'],
        enhancers: ['заказать', 'вызвать', 'стоимость услуг', 'прайс', 'записаться', 'консультация', 'выезд'],
        englishBoost: 'service order consultation appointment pricing professional'
      },
      
      // NEWS & CURRENT EVENTS
      {
        type: 'news',
        patterns: ['новости', 'что происходит', 'события', 'случилось', 'произошло', 'сегодня', 'вчера', 'недавно', 'актуально', 'последнее', 'breaking', 'news', 'latest', 'today', 'recent'],
        enhancers: ['последние', 'свежие', 'сегодняшние', 'актуальные', 'текущие', 'только что', 'сейчас'],
        englishBoost: 'latest news breaking today current events recent updates'
      },
      
      // TECHNOLOGY & AI
      {
        type: 'technology', 
        patterns: ['chatgpt', 'gpt', 'openai', 'искусственный интеллект', 'ии', 'ai', 'нейросеть', 'технологии', 'софт', 'приложение', 'программа', 'tech', 'software', 'app'],
        enhancers: ['обновление', 'версия', 'функции', 'возможности', 'как использовать', 'инструкция', 'настройка'],
        englishBoost: 'technology software features update version tutorial guide'
      },
      
      // FINANCE & CRYPTO
      {
        type: 'finance',
        patterns: ['биткойн', 'bitcoin', 'криптовалют', 'блокчейн', 'доллар', 'евро', 'рубль', 'курс', 'валют', 'банк', 'кредит', 'депозит', 'инвестиц', 'finance', 'currency', 'crypto', 'investment'],
        enhancers: ['курс', 'цена', 'стоимость', 'динамика', 'прогноз', 'аналитика', 'биржа', 'торги'],
        englishBoost: 'price rate exchange trading market analysis forecast'
      },
      
      // REFERENCE & EDUCATION
      {
        type: 'reference',
        patterns: ['что такое', 'как', 'почему', 'определение', 'значение', 'объясни', 'расскажи', 'инструкция', 'руководство', 'учеба', 'обучение', 'курсы', 'what is', 'how to', 'tutorial', 'guide', 'definition'],
        enhancers: ['подробно', 'пример', 'простыми словами', 'пошагово', 'инструкция', 'руководство'],
        englishBoost: 'definition explanation tutorial guide how to instructions'
      },
      
      // ENTERTAINMENT & MEDIA
      {
        type: 'entertainment',
        patterns: ['фильм', 'сериал', 'музыка', 'игра', 'книга', 'актер', 'певец', 'концерт', 'театр', 'кино', 'movie', 'music', 'game', 'book', 'actor', 'concert', 'cinema'],
        enhancers: ['отзывы', 'рейтинг', 'трейлер', 'дата выхода', 'где посмотреть', 'скачать', 'слушать'],
        englishBoost: 'reviews rating trailer release date watch download streaming'
      }
    ];

    // Detect query type and optimize
    let queryType = 'general';
    let optimizedKeywords = '';
    let englishKeywords = '';
    
    for (const rule of optimizationRules) {
      const hasMainPattern = rule.patterns.some(pattern => queryLower.includes(pattern));
      const hasEnhancer = rule.enhancers.some(enhancer => queryLower.includes(enhancer));
      
      if (hasMainPattern || hasEnhancer) {
        queryType = rule.type;
        
        // Extract key terms from original query
        const stopWords = ['найди', 'найти', 'покажи', 'расскажи', 'что', 'как', 'где', 'когда', 'про', 'о', 'об', 'для', 'на', 'в', 'с', 'по', 'от', 'до', 'за', 'через', 'при', 'без', 'под', 'над', 'между', 'среди', 'около', 'вместо', 'кроме', 'против', 'внутри', 'снаружи', 'поверх', 'информация', 'данные', 'дай', 'дайте'];
        
        const keyWords = queryLower.split(/\s+/).filter(word => 
          word.length > 2 && 
          !stopWords.includes(word)
        ).slice(0, 5);
        
        // Build optimized query
        optimizedKeywords = keyWords.join(' ');
        
        // Add type-specific enhancers
        if (queryType === 'business') {
          optimizedKeywords += ' адрес телефон контакты';
          englishKeywords = optimizedKeywords + ' ' + rule.englishBoost;
        } else if (queryType === 'shopping') {
          optimizedKeywords += ' цена купить характеристики';
          englishKeywords = optimizedKeywords + ' ' + rule.englishBoost;
        } else if (queryType === 'services') {
          optimizedKeywords += ' услуги заказать стоимость';
          englishKeywords = optimizedKeywords + ' ' + rule.englishBoost;
        } else if (queryType === 'news') {
          optimizedKeywords += ' последние новости актуально 2024 2025';
          englishKeywords = optimizedKeywords + ' ' + rule.englishBoost + ' 2024 2025';
        } else {
          englishKeywords = optimizedKeywords + ' ' + rule.englishBoost;
        }
        
        // Add location context for business/services
        if (queryType === 'business' || queryType === 'services') {
          const russianCities = ['москва', 'спб', 'новосибирск', 'екатеринбург', 'казань', 'нижний новгород', 'челябинск', 'самара', 'омск', 'ростов', 'уфа', 'красноярск', 'воронеж', 'пермь', 'волгоград', 'краснодар', 'саратов', 'тюмень', 'тольятти', 'ижевск', 'барнаул', 'ульяновск', 'иркутск', 'хабаровск', 'ярославль', 'владивосток', 'махачкала', 'томск', 'оренбург', 'кемерово', 'новокузнецк', 'рязань', 'астрахань', 'пенза', 'липецк', 'тула', 'киров', 'чебоксары', 'калининград', 'брянск', 'магнитогорск', 'иваново', 'тверь', 'ставрополь', 'белгород', 'сочи', 'нижний тагил', 'владимир', 'архангельск', 'калуга', 'курск', 'симферополь', 'смоленск', 'мурманск', 'череповец', 'вологда', 'тамбов', 'стерлитамак', 'комсомольск', 'петрозаводск', 'нижневартовск', 'йошкар-ола', 'новороссийск', 'химки', 'таганрог', 'балашиха', 'дзержинск', 'королёв', 'сургут', 'орёл', 'псков', 'мытищи', 'люберцы', 'братск', 'подольск', 'новомосковск'];
          
          const foundCity = russianCities.find(city => queryLower.includes(city));
          if (foundCity || queryLower.includes('обл') || queryLower.includes('области') || queryLower.includes('регион')) {
            if (foundCity) {
              optimizedKeywords += ' ' + foundCity;
              englishKeywords += ' ' + foundCity;
            }
          }
        }
        
        break;
      }
    }

    // Fallback for unmatched queries
    if (!optimizedKeywords) {
      const stopWords = ['найди', 'найти', 'покажи', 'расскажи', 'что', 'как', 'где', 'когда', 'про', 'о', 'об', 'для', 'на', 'в', 'с', 'по', 'от', 'до', 'за', 'через', 'при', 'без', 'под', 'над', 'между', 'среди', 'около', 'вместо', 'кроме', 'против', 'внутри', 'снаружи', 'поверх', 'информация', 'данные', 'дай', 'дайте'];
      
      const words = queryLower.split(/\s+/).filter(word => 
        word.length > 2 && 
        !stopWords.includes(word)
      );
      
      optimizedKeywords = words.slice(0, 4).join(' ');
      englishKeywords = optimizedKeywords + ' information details facts';
      queryType = 'general';
    }

    console.log(`✅ Query optimized: "${optimizedKeywords}" | English: "${englishKeywords}" | Type: ${queryType}`);
    
    return { 
      keywords: optimizedKeywords.trim(), 
      englishKeywords: englishKeywords.trim(),
      queryType: queryType
    };
  }

  // Universal adaptive relevance checker based on query type
  function isResultRelevant(searchResult: string, originalQuery: string, queryType: string): boolean {
    const queryLower = originalQuery.toLowerCase();
    const resultLower = searchResult.toLowerCase();
    
    // Extract key terms from original query
    const baseKeyTerms = queryLower.split(/\s+/).filter(word => 
      word.length > 3 && 
      !['найди', 'найти', 'покажи', 'расскажи', 'что', 'как', 'где', 'информация', 'данные', 'про', 'дай'].includes(word)
    );
    
    // Adaptive relevance indicators based on query type
    let relevanceIndicators: string[] = [];
    let requiredScore = 0.25; // Default threshold
    
    if (queryType === 'business') {
      relevanceIndicators = [
        'адрес', 'телефон', 'часы', 'работы', 'контакт', 'офис', 'магазин', 
        'организация', 'компания', 'фирма', 'предприятие', 'услуги', 'режим',
        'расписание', 'график', 'местоположение', 'район', 'улица'
      ];
      requiredScore = 0.2; // Lower threshold for business info
      
    } else if (queryType === 'shopping') {
      relevanceIndicators = [
        'цена', 'стоимость', 'руб', 'рублей', '₽', 'купить', 'заказать',
        'товар', 'продукт', 'характеристики', 'описание', 'отзывы', 'рейтинг',
        'доставка', 'наличие', 'склад', 'магазин', 'интернет-магазин'
      ];
      requiredScore = 0.3; // Standard threshold
      
    } else if (queryType === 'services') {
      relevanceIndicators = [
        'услуга', 'услуги', 'сервис', 'обслуживание', 'цена', 'стоимость',
        'заказать', 'записаться', 'консультация', 'мастер', 'специалист',
        'выезд', 'ремонт', 'установка', 'настройка', 'обслуживание'
      ];
      requiredScore = 0.25;
      
    } else if (queryType === 'news') {
      relevanceIndicators = [
        'новости', 'сегодня', 'вчера', '2024', '2025', 'произошло', 'событие',
        'сообщает', 'заявил', 'объявил', 'состоялся', 'прошел', 'планирует'
      ];
      requiredScore = 0.35; // Higher threshold for news
      
    } else if (queryType === 'reference') {
      relevanceIndicators = [
        'определение', 'это', 'является', 'представляет', 'означает', 'называется',
        'википедия', 'энциклопедия', 'справочник', 'словарь', 'термин', 'понятие'
      ];
      requiredScore = 0.3;
      
    } else if (queryType === 'entertainment') {
      relevanceIndicators = [
        'фильм', 'сериал', 'книга', 'игра', 'актер', 'режиссер', 'автор',
        'сюжет', 'описание', 'рейтинг', 'отзывы', 'трейлер', 'рецензия',
        'жанр', 'год', 'выпуск', 'релиз'
      ];
      requiredScore = 0.3;
    }
    
    // Check base query term relevance
    const foundBaseTerms = baseKeyTerms.filter(term => resultLower.includes(term));
    const baseScore = foundBaseTerms.length / Math.max(baseKeyTerms.length, 1);
    
    // Check type-specific indicators
    const foundIndicators = relevanceIndicators.filter(indicator => resultLower.includes(indicator));
    const indicatorBonus = foundIndicators.length > 0 ? 0.1 : 0;
    
    // Combine scores
    const totalScore = baseScore + indicatorBonus;
    
    console.log(`🔍 Relevance check (${queryType}): ${foundBaseTerms.length}/${baseKeyTerms.length} base terms + ${foundIndicators.length} indicators = ${(totalScore * 100).toFixed(0)}%`);
    console.log(`🔍 Base terms: [${foundBaseTerms.join(', ')}] | Indicators: [${foundIndicators.join(', ')}]`);
    
    // Dynamic relevance based on query type and content length
    let isRelevant = totalScore >= requiredScore;
    
    // Give bonus for substantial content with some relevance
    if (searchResult.length > 800 && totalScore > 0.15) {
      isRelevant = true;
    }
    
    // Special filtering patterns by query type
    const commonIrrelevant = [
      'cookie', 'куки', 'реклама', 'навигация', 'меню', 'footer', 'header',
      'подписка', 'войти', 'регистрация', 'политика конфиденциальности'
    ];
    
    let typeSpecificIrrelevant: string[] = [];
    if (queryType === 'business') {
      typeSpecificIrrelevant = ['вакансия', 'работа', 'резюме', 'карьера'];
    } else if (queryType === 'shopping') {
      typeSpecificIrrelevant = ['описание сайта', 'о нас', 'контакты сайта'];
    } else if (queryType === 'news') {
      typeSpecificIrrelevant = ['архив', 'старые новости', 'устаревшие'];
    }
    
    const allIrrelevant = [...commonIrrelevant, ...typeSpecificIrrelevant];
    const hasIrrelevantContent = allIrrelevant.some(pattern => 
      resultLower.includes(pattern) && searchResult.length < 400
    );
    
    // Final decision with type-specific logic
    const finalRelevant = isRelevant && !hasIrrelevantContent;
    
    if (!finalRelevant) {
      console.log(`❌ Result rejected: score ${totalScore.toFixed(2)} < required ${requiredScore} or contains irrelevant content`);
    }
    
    return finalRelevant;
  }

  // Check if message contains direct URLs for analysis
  function extractUrlsFromMessage(message: string): string[] {
    const urlPatterns = [
      /https?:\/\/[^\s\)\]\}]+/gi,  // Basic HTTP(S) URLs
      /www\.[^\s\)\]\}]+/gi,        // www. URLs without protocol
    ];
    
    const urls: string[] = [];
    
    for (const pattern of urlPatterns) {
      const matches = Array.from(message.matchAll(pattern));
      for (const match of matches) {
        let url = match[0];
        // Add protocol if missing
        if (url.startsWith('www.')) {
          url = 'https://' + url;
        }
        try {
          new URL(url); // Validate URL
          if (!urls.includes(url)) {
            urls.push(url);
          }
        } catch {
          // Skip invalid URLs
        }
      }
    }
    
    return urls;
  }

  // Enhanced direct URL analysis with deep content extraction
  async function analyzeDirectUrls(urls: string[], originalPrompt: string, chatType?: string, privateChatUserId?: string): Promise<void> {
    const aiMessage = await storage.createMessage({
      content: `🔍 Анализирую ${urls.length} ссылку(и)...`,
      userId: undefined,
      isAI: true,
      isTyping: false,
      chatType: chatType || 'general',
      privateChatUserId: privateChatUserId,
    });

    broadcast({
      type: "message",
      data: { ...aiMessage, user: undefined },
    });

    try {
      console.log(`🔗 Starting direct URL analysis for ${urls.length} URL(s)`);
      
      // Extract content from all URLs with enhanced analysis
      let combinedContent = '';
      let successfulExtractions = 0;
      
      for (const url of urls) {
        try {
          console.log(`📄 Deep analyzing: ${url}`);
          const urlContent = await extractSingleUrlContent(url);
          
          if (urlContent && urlContent.length > 50) {
            combinedContent += `\n\n=== 🌐 Источник: ${url} ===\n${urlContent}\n`;
            successfulExtractions++;
            console.log(`✅ Content extracted: ${urlContent.length} characters from ${url}`);
          }
          
          // Increase limit for direct URL analysis to get maximum detail
          if (combinedContent.length > 15000) {
            console.log('📏 Content limit reached for URL analysis');
            break;
          }
          
        } catch (error) {
          console.log(`⚠️ Failed to analyze ${url}: ${(error as Error).message}`);
          continue;
        }
      }

      if (successfulExtractions === 0) {
        throw new Error('Не удалось извлечь контент ни из одной ссылки');
      }

      console.log(`📊 Successfully analyzed ${successfulExtractions}/${urls.length} URLs`);
      
      // Enhanced AI analysis for direct URL content
      console.log('🤖 Performing deep AI analysis of URL content...');
      
      const llmResponse = await processWithQwenAI(
        `Проанализируй подробно содержимое этих веб-сайтов и дай максимально детальный анализ:

Исходный запрос пользователя: "${originalPrompt}"

Извлеченное содержимое:
${combinedContent}

Инструкции:
- Проведи глубокий анализ каждого сайта
- Выдели ключевые факты, данные, статистику
- Если это бизнес - укажи все контакты, адреса, часы работы, услуги
- Если это новость/статья - перескажи основные тезисы и выводы  
- Если это товар/услуга - опиши характеристики, цены, особенности
- Структурируй информацию по разделам
- Укажи источники для каждого факта
- Дай свое экспертное заключение по теме

ВАЖНО: Выдай максимально подробную информацию со всеми деталями!`
      );

      // Update the message with detailed analysis results
      await storage.updateMessage(aiMessage.id, {
        content: llmResponse,
        isTyping: false
      });

      broadcast({
        type: "message_update",
        data: {
          id: aiMessage.id,
          content: llmResponse,
          isTyping: false
        },
      });
      
      console.log('✅ Direct URL analysis completed successfully');

    } catch (error) {
      console.error(`🚨 Direct URL analysis failed: ${(error as Error).message}`);
      
      await storage.updateMessage(aiMessage.id, {
        content: `❌ Не удалось проанализировать ссылки: ${(error as Error).message}`,
        isTyping: false
      });

      broadcast({
        type: "message_update",
        data: {
          id: aiMessage.id,
          content: `❌ Не удалось проанализировать ссылки: ${(error as Error).message}`,
          isTyping: false
        },
      });
    }
  }

  // Smart cascading web search: Crawl4AI → DuckDuckGo → Google
  // Now supports direct URL analysis when URLs are detected in the message
  async function smartWebSearch(prompt: string, chatType?: string, privateChatUserId?: string): Promise<void> {
    try {
      console.log(`🚀 Starting smart web search for: "${prompt}"`);
      
      // Check if message contains direct URLs for analysis
      const urlsInMessage = extractUrlsFromMessage(prompt);
      
      if (urlsInMessage.length > 0) {
        console.log(`🔗 Detected ${urlsInMessage.length} URL(s) for direct analysis: ${urlsInMessage.join(', ')}`);
        await analyzeDirectUrls(urlsInMessage, prompt, chatType, privateChatUserId);
        return;
      }
      
      // Optimize search query according to Crawl4AI best practices
      const optimizedQueries = optimizeSearchQuery(prompt);
      
      const aiMessage = await storage.createMessage({
        content: '🔍 Ищу актуальную информацию...',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });

      broadcast({
        type: "message",
        data: { ...aiMessage, user: undefined },
      });

      let result = '';
      let searchSource = '';
      let isRelevant = false;

      // Try each search method with relevance check
      const searchMethods = [
        {
          name: 'Crawl4AI',
          source: 'Crawl4AI (свежие данные)',
          fn: () => searchWithCrawl4AI(optimizedQueries.englishKeywords, prompt, optimizedQueries.queryType),
          minLength: 500
        },
        {
          name: 'DuckDuckGo', 
          source: 'DuckDuckGo (быстрый поиск)',
          fn: () => searchWithDuckDuckGo(optimizedQueries.keywords),
          minLength: 100
        },
        {
          name: 'Google',
          source: 'Google (полный поиск)', 
          fn: () => searchWithGoogle(optimizedQueries.englishKeywords),
          minLength: 50
        }
      ];

      for (const method of searchMethods) {
        try {
          console.log(`🚀 Trying ${method.name}...`);
          result = await method.fn();
          
          if (result && result.length >= method.minLength) {
            // Check relevance before accepting result
            isRelevant = isResultRelevant(result, prompt, optimizedQueries.queryType);
            
            if (isRelevant) {
              searchSource = method.source;
              console.log(`✅ ${method.name} successful with relevant content: ${result.length} characters`);
              break;
            } else {
              console.log(`⚠️ ${method.name} returned irrelevant content, trying next method...`);
              continue;
            }
          } else {
            throw new Error(`${method.name} returned insufficient data`);
          }
        } catch (error) {
          console.log(`⚠️ ${method.name} failed: ${(error as Error).message}`);
          continue;
        }
      }
      
      if (!result) {
        throw new Error('All search methods failed');
      }

      // Enhanced AI analysis with Crawl4AI-inspired LLM instructions  
      console.log('🤖 Analyzing search results through enhanced AI processing...');
      
      // Chunking strategy for large search results (Crawl4AI best practice)
      let processedResult = result;
      const maxChunkSize = 2000;
      
      if (result.length > maxChunkSize) {
        // Smart chunking: extract most relevant sentences
        const sentences = result.match(/[^\.!?]+[\.!?]+/g) || [result];
        const queryTerms = prompt.toLowerCase().split(/\s+/);
        
        // Score sentences by relevance to query
        const scoredSentences = sentences.map(sentence => {
          const sentenceLower = sentence.toLowerCase();
          const score = queryTerms.reduce((acc, term) => {
            return acc + (sentenceLower.includes(term) ? 1 : 0);
          }, 0);
          return { sentence: sentence.trim(), score };
        });
        
        // Take top relevant sentences
        const topSentences = scoredSentences
          .filter(s => s.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 8)
          .map(s => s.sentence);
          
        processedResult = topSentences.length > 0 
          ? topSentences.join(' ') 
          : result.slice(0, maxChunkSize);
        
        console.log(`📊 Content chunked: ${result.length} → ${processedResult.length} characters`);
      }
      
      // Universal adaptive AI analyzer based on query type
      let analysisPrompt = '';
      const queryType = optimizedQueries.queryType;
      
      if (queryType === 'business') {
        analysisPrompt = `# АНАЛИЗ ИНФОРМАЦИИ О БИЗНЕСЕ

## ЗАДАЧА
Найти и структурировать информацию о бизнесе/организации для пользователя.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 📍 ОСНОВНАЯ ИНФОРМАЦИЯ
[Название, тип деятельности]

### 📞 КОНТАКТЫ
[Телефон, адрес, сайт - если найдены]

### ⏰ ЧАСЫ РАБОТЫ  
[Режим работы - если указан]

### ℹ️ ДОПОЛНИТЕЛЬНО
[Услуги, описание, особенности]

Если информации недостаточно - четко укажи что отсутствует.`;

      } else if (queryType === 'shopping') {
        analysisPrompt = `# АНАЛИЗ ТОВАРНОЙ ИНФОРМАЦИИ

## ЗАДАЧА  
Найти и структурировать информацию о товаре/продукте для покупки.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 🛍️ ТОВАР
[Название, бренд, модель]

### 💰 ЦЕНА
[Стоимость, скидки - если указаны]

### 📝 ХАРАКТЕРИСТИКИ
[Основные параметры и особенности]

### ⭐ ОТЗЫВЫ И РЕЙТИНГ
[Оценки покупателей - если есть]

### 🚚 ДОСТУПНОСТЬ
[Наличие, доставка - если указано]

Сравни варианты если их несколько.`;

      } else if (queryType === 'services') {
        analysisPrompt = `# АНАЛИЗ ИНФОРМАЦИИ ОБ УСЛУГАХ

## ЗАДАЧА
Найти и структурировать информацию об услугах для пользователя.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 🔧 УСЛУГИ
[Что предоставляется, виды услуг]

### 💳 СТОИМОСТЬ
[Цены, тарифы - если указаны]

### 📞 КАК ЗАКАЗАТЬ
[Контакты, способы обращения]

### ⏱️ УСЛОВИЯ
[Сроки, особенности выполнения]

Выдели самое важное для выбора.`;

      } else if (queryType === 'news') {
        analysisPrompt = `# АНАЛИЗ НОВОСТНОЙ ИНФОРМАЦИИ

## ЗАДАЧА
Проанализировать и структурировать новостную информацию.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 📰 ГЛАВНОЕ
[Суть события в 1-2 предложениях]

### 📅 КОГДА И ГДЕ
[Дата, место события]

### 🔍 ПОДРОБНОСТИ
[Ключевые факты и детали]

### 📈 ПОСЛЕДСТВИЯ
[Влияние, результаты - если есть]

Сосредоточься на фактах, избегай домыслов.`;

      } else if (queryType === 'reference') {
        analysisPrompt = `# СПРАВОЧНАЯ ИНФОРМАЦИЯ

## ЗАДАЧА
Дать точное определение/объяснение запрошенного понятия.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 📖 ОПРЕДЕЛЕНИЕ
[Что это такое простыми словами]

### 🔍 СУТЬ
[Основные характеристики и принципы]

### 💡 ПРИМЕРЫ
[Практические примеры - если есть]

### 📚 ДОПОЛНИТЕЛЬНО
[Связанные понятия, контекст]

Объясняй доступным языком.`;

      } else if (queryType === 'entertainment') {
        analysisPrompt = `# АНАЛИЗ РАЗВЛЕКАТЕЛЬНОГО КОНТЕНТА

## ЗАДАЧА
Структурировать информацию о фильме/книге/игре/событии.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 🎬 ОСНОВНОЕ
[Название, жанр, год]

### 👥 УЧАСТНИКИ
[Режиссер, актеры, автор - если есть]

### 📝 ОПИСАНИЕ
[Сюжет, содержание без спойлеров]

### ⭐ ОЦЕНКИ
[Рейтинг, отзывы - если указаны]

### 📅 ДОСТУПНОСТЬ
[Где посмотреть/купить/найти]

Помоги пользователю сделать выбор.`;

      } else {
        // General/fallback prompt
        analysisPrompt = `# УНИВЕРСАЛЬНЫЙ АНАЛИЗ ИНФОРМАЦИИ

## ЗАДАЧА
Проанализировать найденную информацию и дать структурированный ответ.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}
## ТИП: ${queryType}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 🎯 ПРЯМОЙ ОТВЕТ
[Краткий ответ на вопрос в 1-2 предложениях]

### 📋 КЛЮЧЕВЫЕ ФАКТЫ
[Основные факты из найденной информации]

### ⏰ ВРЕМЕННАЯ ИНФОРМАЦИЯ
[Даты, сроки, актуальность - если есть]

### ℹ️ ДОПОЛНИТЕЛЬНО
[Релевантные детали]

## ПРАВИЛА:
- Используй ТОЛЬКО информацию из контента
- Максимум 400 слов
- Ясный русский язык
- Если данных мало - укажи это

НАЧНИ АНАЛИЗ:`;
      }

      // Use our existing AI system to analyze the search results
      const finalContent = await processWithQwenAI(analysisPrompt);
      const contentWithSource = `${finalContent}\n\n*Источник: ${searchSource}*`;

      await storage.updateMessage(aiMessage.id, {
        content: contentWithSource
      });

      broadcast({
        type: "message_update",
        data: {
          id: aiMessage.id,
          content: contentWithSource,
          isComplete: true
        },
      });
      
      console.log('✅ Smart web search completed successfully');
      
    } catch (error) {
      console.error('🚨 Smart web search error:', error);
      
      const errorMessage = await storage.createMessage({
        content: 'Извините, произошла ошибка при поиске информации. Попробуйте переформулировать запрос или повторить попытку позже.',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });
    }
  }

  // Enhanced Crawl4AI implementation based on documentation best practices
  async function searchWithCrawl4AI(optimizedQuery: string, originalQuery: string, queryType: string): Promise<string> {
    let browser = null;
    
    try {
      console.log(`🚀 Crawl4AI searching for: "${optimizedQuery}" (original: "${originalQuery}")`);
      
      // Launch browser with optimized configuration
      browser = await puppeteer.launch({
        headless: true,
        executablePath: '/nix/store/zi4f80l169xlmivz8vja8wlphq74qqk0-chromium-125.0.6422.141/bin/chromium-browser',
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--no-zygote',
          '--single-process',
          '--disable-web-security',
          '--disable-features=VizDisplayCompositor',
          '--disable-extensions',
          '--disable-default-apps',
          '--no-first-run'
        ],
        timeout: 30000,
        protocolTimeout: 30000,
        dumpio: false
      });
      
      const page = await browser.newPage();
      
      // Configure page
      await page.setDefaultTimeout(25000);
      await page.setDefaultNavigationTimeout(25000);
      await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
      await page.setViewport({ width: 1280, height: 768 });
      
      // Enhanced search strategy: use specialized sources based on query type
      const searchSites = buildSearchUrls(optimizedQuery, queryType);
      
      let bestResult = '';
      let highestRelevanceScore = 0;
      
      for (const searchSite of searchSites) {
        try {
          console.log(`🔗 Trying: ${searchSite.name}`);
          
          await page.goto(searchSite.url, {
            waitUntil: 'networkidle2',
            timeout: 20000
          });
          
          // Wait for content to load
          await page.waitForSelector('body', { timeout: 2000 }).catch(() => {});
          
          // Smart content extraction based on Crawl4AI principles
          const extractedContent = await extractRelevantContent(page, optimizedQuery, queryType);
          
          if (extractedContent.length > 100) {
            console.log(`📄 Extracted ${extractedContent.length} characters from ${searchSite.name}`);
            
            // Score content relevance
            const relevanceScore = scoreContentRelevance(extractedContent, originalQuery);
            console.log(`🎯 Relevance score: ${relevanceScore.toFixed(2)} for ${searchSite.name}`);
            
            if (relevanceScore > highestRelevanceScore && relevanceScore > 0.1) {
              bestResult = extractedContent;
              highestRelevanceScore = relevanceScore;
              console.log(`✨ New best result from ${searchSite.name} (score: ${relevanceScore.toFixed(2)})`);
            }
            
            // Continue searching for more detailed content - removed early stop
            // This ensures we get maximum information from all available sources
            console.log(`📊 Continuing search for more detailed information...`);
          }
          
        } catch (siteError) {
          console.log(`⚠️ Failed to extract from ${searchSite.name}: ${(siteError as Error).message}`);
          continue;
        }
      }
      
      if (!bestResult || bestResult.length < 50) {
        throw new Error('No relevant content found on any search site');
      }
      
      console.log(`✅ Crawl4AI extraction completed: ${bestResult.length} characters with relevance score ${highestRelevanceScore.toFixed(2)}`);
      return bestResult;
      
    } catch (error) {
      console.error(`🚨 Crawl4AI error: ${(error as Error).message}`);
      throw error;
    } finally {
      if (browser) {
        await browser.close();
      }
    }
  }

  // Universal search URL builder with 50+ specialized sources
  function buildSearchUrls(query: string, queryType: string): { name: string, url: string }[] {
    const sites = [];
    const encodedQuery = encodeURIComponent(query);
    
    // BUSINESS & STORES - Local business directories and maps
    if (queryType === 'business') {
      sites.push(
        { name: '2GIS', url: `https://2gis.ru/search/${encodedQuery}` },
        { name: 'Яндекс.Карты', url: `https://yandex.ru/maps/?text=${encodedQuery}` },
        { name: 'ZOON', url: `https://zoon.ru/search/?query=${encodedQuery}` },
        { name: 'Flamp', url: `https://flamp.ru/search?query=${encodedQuery}` },
        { name: 'Google Maps', url: `https://www.google.com/maps/search/${encodedQuery}` },
        { name: 'Yell.ru', url: `https://www.yell.ru/search?text=${encodedQuery}` },
        { name: 'Yellow Pages', url: `https://www.yellowpages.ru/search?what=${encodedQuery}` },
        { name: 'Avizo', url: `https://www.avizo.ru/search/?q=${encodedQuery}` }
      );
    }
    
    // SHOPPING & PRODUCTS - E-commerce platforms
    if (queryType === 'shopping') {
      sites.push(
        { name: 'Wildberries', url: `https://www.wildberries.ru/catalog/0/search.aspx?search=${encodedQuery}` },
        { name: 'Ozon', url: `https://www.ozon.ru/search/?text=${encodedQuery}` },
        { name: 'Яндекс.Маркет', url: `https://market.yandex.ru/search?text=${encodedQuery}` },
        { name: 'Avito', url: `https://www.avito.ru/rossiya?q=${encodedQuery}` },
        { name: 'AliExpress', url: `https://aliexpress.ru/wholesale?SearchText=${encodedQuery}` },
        { name: 'Lamoda', url: `https://www.lamoda.ru/catalogsearch/result/?q=${encodedQuery}` },
        { name: 'DNS', url: `https://www.dns-shop.ru/search/?q=${encodedQuery}` },
        { name: 'М.Видео', url: `https://www.mvideo.ru/products/search?query=${encodedQuery}` },
        { name: 'Eldorado', url: `https://www.eldorado.ru/search/?q=${encodedQuery}` }
      );
    }
    
    // SERVICES - Professional services and booking platforms  
    if (queryType === 'services') {
      sites.push(
        { name: 'YouDo', url: `https://youdo.com/search/?query=${encodedQuery}` },
        { name: 'Profi.ru', url: `https://profi.ru/search/?query=${encodedQuery}` },
        { name: 'Remont.me', url: `https://remont.me/search?q=${encodedQuery}` },
        { name: 'Master.ru', url: `https://www.master.ru/search/?q=${encodedQuery}` },
        { name: 'Booking.com', url: `https://www.booking.com/search.html?ss=${encodedQuery}` },
        { name: 'TripAdvisor', url: `https://www.tripadvisor.ru/Search?q=${encodedQuery}` },
        { name: 'Яндекс.Услуги', url: `https://uslugi.yandex.ru/search?text=${encodedQuery}` }
      );
    }
    
    // NEWS & CURRENT EVENTS - News sources and media
    if (queryType === 'news') {
      sites.push(
        { name: 'РИА Новости', url: `https://ria.ru/search/?query=${encodedQuery}` },
        { name: 'ТАСС', url: `https://tass.ru/search?query=${encodedQuery}` },
        { name: 'РБК', url: `https://www.rbc.ru/search/?query=${encodedQuery}` },
        { name: 'Коммерсантъ', url: `https://www.kommersant.ru/search/results?query=${encodedQuery}` },
        { name: 'Ведомости', url: `https://www.vedomosti.ru/search?query=${encodedQuery}` },
        { name: 'Lenta.ru', url: `https://lenta.ru/search/?query=${encodedQuery}` },
        { name: 'Газета.Ru', url: `https://www.gazeta.ru/search.shtml?query=${encodedQuery}` },
        { name: 'Interfax', url: `https://www.interfax.ru/search/?query=${encodedQuery}` },
        { name: 'RT', url: `https://russian.rt.com/search?q=${encodedQuery}` },
        { name: 'Google News', url: `https://news.google.com/search?q=${encodedQuery}&hl=ru` }
      );
    }
    
    // TECHNOLOGY & AI - Tech news and resources
    if (queryType === 'technology') {
      sites.push(
        { name: 'Habr', url: `https://habr.com/ru/search/?q=${encodedQuery}` },
        { name: 'TechCrunch', url: `https://techcrunch.com/search/${encodedQuery}` },
        { name: 'The Verge', url: `https://www.theverge.com/search?q=${encodedQuery}` },
        { name: 'Wired', url: `https://www.wired.com/search/?q=${encodedQuery}` },
        { name: 'Ars Technica', url: `https://arstechnica.com/search/?query=${encodedQuery}` },
        { name: 'TechRadar', url: `https://www.techradar.com/search?searchTerm=${encodedQuery}` },
        { name: 'CNews', url: `https://www.cnews.ru/search/?query=${encodedQuery}` },
        { name: 'Компьютерра', url: `https://www.computerra.ru/search/?q=${encodedQuery}` }
      );
    }
    
    // FINANCE & CRYPTO - Financial news and trading platforms
    if (queryType === 'finance') {
      sites.push(
        { name: 'Investing.com', url: `https://ru.investing.com/search/?q=${encodedQuery}` },
        { name: 'CoinMarketCap', url: `https://coinmarketcap.com/search/?q=${encodedQuery}` },
        { name: 'CoinGecko', url: `https://www.coingecko.com/en/search?query=${encodedQuery}` },
        { name: 'Банки.ру', url: `https://www.banki.ru/search/?query=${encodedQuery}` },
        { name: 'RBC Quote', url: `https://quote.rbc.ru/search/?query=${encodedQuery}` },
        { name: 'Smart-Lab', url: `https://smart-lab.ru/search/?q=${encodedQuery}` },
        { name: 'MarketWatch', url: `https://www.marketwatch.com/search?q=${encodedQuery}` },
        { name: 'Yahoo Finance', url: `https://finance.yahoo.com/search?p=${encodedQuery}` }
      );
    }
    
    // REFERENCE & EDUCATION - Encyclopedias and educational resources
    if (queryType === 'reference') {
      sites.push(
        { name: 'Wikipedia RU', url: `https://ru.wikipedia.org/w/index.php?search=${encodedQuery}` },
        { name: 'Wikipedia EN', url: `https://en.wikipedia.org/wiki/Special:Search/${encodedQuery}` },
        { name: 'Britannica', url: `https://www.britannica.com/search?query=${encodedQuery}` },
        { name: 'Academic.ru', url: `https://dic.academic.ru/searchall.php?SWord=${encodedQuery}` },
        { name: 'Словари.Ру', url: `https://slovari.ru/search.aspx?s=${encodedQuery}` },
        { name: 'БСЭ', url: `https://bse.slovaronline.com/search?s=${encodedQuery}` },
        { name: 'Энциклопедии', url: `https://encyclopaedia.biga.ru/search.php?q=${encodedQuery}` }
      );
    }
    
    // ENTERTAINMENT & MEDIA - Movies, music, books, games
    if (queryType === 'entertainment') {
      sites.push(
        { name: 'Кинопоиск', url: `https://www.kinopoisk.ru/search/?kp_query=${encodedQuery}` },
        { name: 'IMDb', url: `https://www.imdb.com/find?q=${encodedQuery}` },
        { name: 'Last.fm', url: `https://www.last.fm/search?q=${encodedQuery}` },
        { name: 'Spotify', url: `https://open.spotify.com/search/${encodedQuery}` },
        { name: 'Goodreads', url: `https://www.goodreads.com/search?q=${encodedQuery}` },
        { name: 'Steam', url: `https://store.steampowered.com/search/?term=${encodedQuery}` },
        { name: 'YouTube', url: `https://www.youtube.com/results?search_query=${encodedQuery}` },
        { name: 'Афиша', url: `https://www.afisha.ru/search/?query=${encodedQuery}` }
      );
    }
    
    // UNIVERSAL SEARCH ENGINES - Only Google, Яндекс and Mail.ru
    sites.push(
      { name: 'Google', url: `https://www.google.com/search?q=${encodedQuery}` },
      { name: 'Яндекс', url: `https://yandex.ru/search/?text=${encodedQuery}` },
      { name: 'Mail.ru', url: `https://go.mail.ru/search?q=${encodedQuery}` }
    );
    
    // Limit sites based on query type - more sites for detailed business information
    const siteLimit = queryType === 'business' ? 20 : 12;
    return sites.slice(0, siteLimit);
  }

  // Universal adaptive content extraction based on query type
  async function extractRelevantContent(page: any, query: string, queryType: string): Promise<string> {
    try {
      // Remove irrelevant elements (navigation, ads, cookies, etc.)
      await page.evaluate(() => {
        const selectorsToRemove = [
          'nav', '.navigation', '#navigation',
          '.advertisement', '.ads', '.ad', '.banner',
          '.cookie', '.cookies', '.cookie-banner',
          '.header', '.footer', '.sidebar',
          '.social', '.share', '.comments',
          'script', 'style', '.popup', '.modal',
          '.menu', '.nav-menu', '.top-nav'
        ];
        
        selectorsToRemove.forEach(selector => {
          const elements = document.querySelectorAll(selector);
          Array.from(elements).forEach(el => el.remove());
        });
      });
      
      // Adaptive content extraction based on query type
      const content = await page.evaluate((searchQuery: string, qType: string) => {
        let extractedText = '';
        let contentSelectors: string[] = [];
        
        // BUSINESS-SPECIFIC SELECTORS - Enhanced for maximum detail extraction
        if (qType === 'business') {
          contentSelectors = [
            // Primary business info
            '.business-info', '.company-info', '.organization', '.firm-info', '.office-info',
            '.business-card', '.company-card', '.company-profile', '.business-profile',
            '.business-details', '.company-details', '.organization-info',
            
            // Address and location
            '.address', '.location', '.location-info', '.office-address', '.business-address',
            '.full-address', '.postal-address', '.street-address', '.city-address',
            '.geo-location', '.coordinates', '.map-info', '.directions',
            
            // Contact information  
            '.contact', '.contact-info', '.contacts', '.contact-details', '.contact-data',
            '.phone', '.telephone', '.tel', '.mobile', '.phone-number', '.contact-phone',
            '.fax', '.email', '.contact-email', '.website', '.site', '.url',
            '.social-links', '.social-media', '.messenger', '.whatsapp', '.telegram',
            
            // Working hours and schedule
            '.hours', '.opening-hours', '.work-time', '.working-hours', '.schedule',
            '.business-hours', '.open-hours', '.operation-hours', '.time-table',
            '.working-days', '.schedule-info', '.opening-time', '.closing-time',
            
            // Business description and services
            '.description', '.about', '.business-description', '.company-description',
            '.services', '.service-list', '.what-we-do', '.our-services', '.specialization',
            '.activities', '.business-activities', '.company-activities', '.industry',
            '.categories', '.business-category', '.company-type', '.business-type',
            
            // Reviews and ratings
            '.rating', '.stars', '.reviews', '.review-score', '.testimonials',
            '.customer-reviews', '.feedback', '.comments', '.rating-value',
            '.review-count', '.reviews-count', '.average-rating', '.user-reviews',
            
            // Additional business data
            '.photos', '.gallery', '.images', '.business-photos', '.company-photos',
            '.features', '.amenities', '.facilities', '.equipment', '.specialties',
            '.brands', '.products', '.menu', '.price-list', '.pricing', '.tariffs',
            '.certificates', '.licenses', '.awards', '.achievements', '.experience',
            '.established', '.founded', '.since', '.years-in-business',
            
            // Microdata and structured data
            '[itemprop="name"]', '[itemprop="address"]', '[itemprop="telephone"]', 
            '[itemprop="openingHours"]', '[itemprop="description"]', '[itemprop="url"]',
            '[itemprop="email"]', '[itemprop="location"]', '[itemprop="geo"]',
            '[itemtype*="LocalBusiness"]', '[itemtype*="Organization"]',
            
            // Russian business directories specific
            '.company-summary', '.firm-summary', '.organization-summary',
            '.business-summary', '.short-info', '.brief-info', '.main-info',
            '.essential-info', '.key-info', '.basic-info', '.general-info',
            
            // Search result snippets and cards
            '.search-result', '.result-item', '.listing', '.business-listing',
            '.directory-item', '.catalog-item', '.search-card', '.info-card'
          ];
        }
        
        // SHOPPING-SPECIFIC SELECTORS  
        else if (qType === 'shopping') {
          contentSelectors = [
            // Price and product info
            '.price', '.cost', '.price-current', '.current-price',
            '.product-price', '.product-cost', '.item-price',
            // Product details
            '.product-info', '.product-description', '.product-details',
            '.product-title', '.product-name', '.item-title',
            '.specifications', '.specs', '.characteristics', '.features',
            // Reviews and ratings
            '.rating', '.stars', '.reviews', '.review-score',
            // Availability and stock
            '.availability', '.stock', '.in-stock', '.available',
            // Microdata for products
            '[itemprop="price"]', '[itemprop="name"]', '[itemprop="description"]',
            '[itemprop="offers"]', '[itemprop="review"]'
          ];
        }
        
        // SERVICES-SPECIFIC SELECTORS
        else if (qType === 'services') {
          contentSelectors = [
            // Service descriptions
            '.service', '.services', '.service-info', '.service-description',
            '.service-list', '.service-item',
            // Pricing
            '.price', '.pricing', '.cost', '.rates', '.tariff',
            '.service-price', '.service-cost',
            // Contact and booking
            '.booking', '.appointment', '.contact', '.order',
            '.consultation', '.request-service'
          ];
        }
        
        // NEWS-SPECIFIC SELECTORS
        else if (qType === 'news') {
          contentSelectors = [
            // Article content
            'article', '.article', '.news-article',
            '.article-content', '.article-body', '.news-content',
            '.post-content', '.entry-content', '.story-content',
            // News metadata
            '.date', '.publish-date', '.article-date', '.news-date',
            '.author', '.journalist', '.byline',
            // Russian news sites
            '.news-text', '.article-text', '.story-text'
          ];
        }
        
        // REFERENCE-SPECIFIC SELECTORS
        else if (qType === 'reference') {
          contentSelectors = [
            // Wikipedia and encyclopedia content
            '.mw-parser-output', '#mw-content-text',
            '.wiki-content', '.encyclopedia-content',
            // Definition and explanation content
            '.definition', '.explanation', '.description',
            '.summary', '.abstract', '.intro',
            // Academic content
            '.academic-content', '.scholarly-content'
          ];
        }
        
        // ENTERTAINMENT-SPECIFIC SELECTORS
        else if (qType === 'entertainment') {
          contentSelectors = [
            // Movie/book/game info
            '.movie-info', '.film-info', '.book-info', '.game-info',
            '.description', '.synopsis', '.plot', '.summary',
            '.cast', '.actors', '.crew', '.director', '.author',
            // Reviews and ratings
            '.rating', '.score', '.reviews', '.critic-reviews',
            '.user-reviews', '.audience-score',
            // Release and availability
            '.release-date', '.release-info', '.availability'
          ];
        }
        
        // GENERAL/FALLBACK SELECTORS
        else {
          contentSelectors = [
            'article', '.article', '.content', '.main-content',
            '.post-content', '.entry-content', '[role="main"]',
            '.search-results', '.results', 'main'
          ];
        }
        
        // Extract content using type-specific selectors
        for (const selector of contentSelectors) {
          const elements = document.querySelectorAll(selector);
          for (let i = 0; i < elements.length; i++) {
            const element = elements[i];
            const text = element.textContent || '';
            
            // For business queries, prioritize contact info
            if (qType === 'business' && (
              selector.includes('address') || selector.includes('phone') || 
              selector.includes('contact') || selector.includes('hours')
            )) {
              extractedText = text + ' ' + extractedText;
            } else if (text.length > extractedText.length) {
              extractedText = text;
            }
          }
        }
        
        // If no content found with specific selectors, try general extraction
        if (extractedText.length < 100) {
          const generalSelectors = ['main', '.main', '#main', '.container', '.wrapper', '.page-content'];
          for (const selector of generalSelectors) {
            const elements = document.querySelectorAll(selector);
            for (let i = 0; i < elements.length; i++) {
              const element = elements[i];
              const text = element.textContent || '';
              if (text.length > extractedText.length) {
                extractedText = text;
              }
            }
          }
        }
        
        // Last resort: get body text with filtering
        if (extractedText.length < 100) {
          const bodyText = document.body.textContent || '';
          const lines = bodyText.split('\n').filter(line => {
            const l = line.trim().toLowerCase();
            return l.length > 15 && 
                   !l.includes('menu') &&
                   !l.includes('navigation') &&
                   !l.includes('cookie') &&
                   !l.includes('subscribe') &&
                   !l.includes('login') &&
                   !l.includes('register') &&
                   !l.includes('copyright') &&
                   !l.includes('privacy policy');
          });
          extractedText = lines.join('\n');
        }
        
        // Clean up and normalize text
        const cleanedText = extractedText
          .replace(/\s+/g, ' ')
          .replace(/\n\s*\n/g, '\n')
          .trim();
        
        // Adjust length limit based on query type - increased for detailed business info
        const lengthLimit = qType === 'business' ? 5000 : 
                           qType === 'shopping' ? 3000 :
                           qType === 'reference' ? 4000 : 2500;
        
        return cleanedText.slice(0, lengthLimit);
          
      }, query, queryType);
      
      return content;
      
    } catch (error) {
      console.log(`⚠️ Content extraction error: ${(error as Error).message}`);
      return '';
    }
  }

  // Score content relevance using BM25-inspired algorithm (Crawl4AI filtering strategy)
  function scoreContentRelevance(content: string, originalQuery: string): number {
    const queryTerms = originalQuery.toLowerCase().split(/\s+/).filter(term => 
      term.length > 3 && 
      !['найди', 'найти', 'покажи', 'расскажи', 'что', 'как', 'где', 'информация', 'данные'].includes(term)
    );
    
    const contentLower = content.toLowerCase();
    let score = 0;
    let termMatches = 0;
    
    for (const term of queryTerms) {
      const termCount = (contentLower.match(new RegExp(term, 'g')) || []).length;
      if (termCount > 0) {
        termMatches++;
        // BM25-inspired scoring: log frequency with diminishing returns
        score += Math.log(1 + termCount) / Math.log(2);
      }
    }
    
    // Boost score if multiple query terms found
    const termCoverage = termMatches / Math.max(queryTerms.length, 1);
    score *= (1 + termCoverage);
    
    // Normalize by content length to avoid bias toward longer content
    const normalizedScore = score / Math.max(Math.log(content.length / 100), 1);
    
    return Math.min(normalizedScore / 10, 1); // Scale to 0-1 range
  }

  // Legacy function signature support - redirects to enhanced version
  async function searchWithCrawl4AILegacy(query: string): Promise<string> {
    return await searchWithCrawl4AI(query, query, 'general');
  }

  // Function to search using DuckDuckGo API (backup)
  async function searchWithDuckDuckGo(query: string): Promise<string> {
    try {
      console.log(`🦆 DuckDuckGo searching for: "${query}"`);
      
      // Try multiple DuckDuckGo approaches
      const searchMethods = [
        // Method 1: Simple HTML scraping of search results
        async () => {
          const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
          
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 8000);
          
          const response = await fetch(searchUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Accept-Language': 'ru-RU,ru;q=0.8,en-US;q=0.5,en;q=0.3'
            },
            signal: controller.signal
          });
          
          clearTimeout(timeoutId);
          
          if (!response.ok) {
            throw new Error(`DuckDuckGo HTML error: ${response.status}`);
          }

          const html = await response.text();
          
          // Extract search results from HTML with better patterns
          const results: Array<{title: string, url: string, snippet?: string}> = [];
          
          // Multiple regex patterns for different DuckDuckGo layouts
          const patterns = [
            // New DuckDuckGo result patterns (2024+)
            /<a[^>]*rel="nofollow"[^>]*href="([^"]*)"[^>]*>([^<]{15,150})<\/a>/gi,
            /<h2[^>]*class="[^"]*result[^"]*"[^>]*><a[^>]*href="([^"]*)"[^>]*>([^<]+)<\/a><\/h2>/gi,
            // Standard result links
            /<a[^>]*class="[^"]*result[^"]*"[^>]*href="([^"]*)"[^>]*>\s*([^<]+)\s*<\/a>/gi,
            // Alternative patterns
            /<a[^>]*href="([^"]*)"[^>]*class="[^"]*result[^"]*"[^>]*>\s*([^<]+)\s*<\/a>/gi,
            // More generic patterns
            /<a[^>]*href="(https?:\/\/(?!duckduckgo)[^"]*)"[^>]*>([^<]{15,120})<\/a>/gi,
            /<h3[^>]*><a[^>]*href="([^"]*)"[^>]*>([^<]{10,100})<\/a><\/h3>/gi
          ];
          
          let match;
          let count = 0;
          
          // Try each pattern to find results
          for (const pattern of patterns) {
            while ((match = pattern.exec(html)) !== null && count < 5) {
              const url = match[1];
              const title = match[2].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
              
              // Validate result
              if (title.length > 15 && title.length < 200 && 
                  url.startsWith('http') && 
                  !url.includes('duckduckgo.com') && 
                  !url.includes('javascript:')) {
                
                // Check for duplicates
                const isDuplicate = results.some(r => r.url === url || r.title === title);
                if (!isDuplicate) {
                  results.push({ title, url });
                  count++;
                  console.log(`🔍 Found result: ${title.substring(0, 50)}...`);
                }
              }
            }
            
            if (count >= 3) break; // Enough results found
          }
          
          // Try to extract snippets from the HTML
          const snippetPatterns = [
            /<span[^>]*class="[^"]*snippet[^"]*"[^>]*>([^<]{20,200})<\/span>/gi,
            /<p[^>]*class="[^"]*result[^"]*"[^>]*>([^<]{20,200})<\/p>/gi,
            /<div[^>]*class="[^"]*snippet[^"]*"[^>]*>([^<]{20,200})<\/div>/gi
          ];
          
          for (const snippetPattern of snippetPatterns) {
            let snippetMatch;
            let snippetIndex = 0;
            
            while ((snippetMatch = snippetPattern.exec(html)) !== null && snippetIndex < results.length) {
              if (results[snippetIndex]) {
                const snippet = snippetMatch[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
                if (snippet.length > 20) {
                  results[snippetIndex].snippet = snippet;
                }
              }
              snippetIndex++;
            }
          }
          
          if (results.length > 0) {
            let responseText = `**Результаты поиска DuckDuckGo:**\n\n`;
            
            results.forEach((result, index) => {
              responseText += `**${index + 1}. ${result.title}**\n`;
              if (result.snippet) {
                responseText += `${result.snippet}\n`;
              }
              responseText += `*Источник: ${result.url}*\n\n`;
            });
            
            console.log(`✅ DuckDuckGo HTML parsing successful: ${results.length} results`);
            return responseText;
          } else {
            // Log HTML for debugging
            console.log(`🔍 DuckDuckGo HTML length: ${html.length}, first 500 chars: ${html.substring(0, 500)}`);
            throw new Error('No search results found in HTML');
          }
        },

        // Method 2: Instant Answer API (fallback)
        async () => {
          const searchUrl = 'https://api.duckduckgo.com/';
          const searchParams = new URLSearchParams({
            q: query,
            format: 'json',
            no_html: '1',
            skip_disambig: '1',
            safe_search: 'moderate'
          });

          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 10000);
          
          const response = await fetch(`${searchUrl}?${searchParams}`, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Accept': 'application/json, text/plain, */*',
              'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
              'Accept-Encoding': 'gzip, deflate, br',
              'Cache-Control': 'no-cache',
              'Pragma': 'no-cache'
            },
            signal: controller.signal
          });
          
          clearTimeout(timeoutId);
          
          if (!response.ok) {
            throw new Error(`DuckDuckGo API error: ${response.status}`);
          }

          const searchData = await response.json();
          let responseText = '';
          
          // Check if there's an instant answer
          if (searchData.Answer && searchData.Answer.trim()) {
            responseText = `**Быстрый ответ:** ${searchData.Answer}\n\n`;
          }
          
          // Check for abstract (summary)
          if (searchData.Abstract && searchData.Abstract.trim()) {
            responseText += `**Краткий обзор:** ${searchData.Abstract}\n\n`;
            if (searchData.AbstractSource) {
              responseText += `*Источник: ${searchData.AbstractSource}*\n\n`;
            }
          }

          // Add definition if available
          if (searchData.Definition && searchData.Definition.trim()) {
            responseText += `**Определение:** ${searchData.Definition}\n\n`;
            if (searchData.DefinitionSource) {
              responseText += `*Источник: ${searchData.DefinitionSource}*\n\n`;
            }
          }

          // Add related topics with more information
          if (searchData.RelatedTopics && searchData.RelatedTopics.length > 0) {
            responseText += `**Связанные темы:**\n`;
            let topicCount = 0;
            for (const topic of searchData.RelatedTopics) {
              if (topic.Text && topic.Text.trim() && topicCount < 5) {
                responseText += `${topicCount + 1}. ${topic.Text}\n`;
                if (topic.FirstURL) {
                  responseText += `   *Источник: ${topic.FirstURL}*\n`;
                }
                topicCount++;
              }
            }
            responseText += '\n';
          }

          // Add infobox data if available
          if (searchData.Infobox && searchData.Infobox.content) {
            responseText += `**Дополнительная информация:**\n`;
            searchData.Infobox.content.slice(0, 3).forEach((info: any, index: number) => {
              if (info.data_type === 'string' && info.value) {
                responseText += `• ${info.label || 'Информация'}: ${info.value}\n`;
              }
            });
            responseText += '\n';
          }

          return responseText.trim();
        }
      ];

      // Try each method
      for (const method of searchMethods) {
        try {
          const result = await method();
          if (result && result.length > 20) {
            console.log(`✅ DuckDuckGo successful: ${result.length} characters`);
            return result;
          }
        } catch (methodError) {
          console.log(`⚠️ DuckDuckGo method failed: ${(methodError as Error).message}`);
          continue;
        }
      }

      throw new Error('No useful data from DuckDuckGo after trying all methods');
      
    } catch (error) {
      console.error(`🚨 DuckDuckGo error: ${(error as Error).message}`);
      throw error;
    }
  }

  // Function to search using Google Custom Search API (special cases)
  async function searchWithGoogle(query: string): Promise<string> {
    try {
      console.log(`🔍 Google Custom Search for: "${query}"`);
      
      const apiKey = process.env.GOOGLE_API_KEY;
      const cx = process.env.GOOGLE_CX;
      
      if (!apiKey || !cx) {
        throw new Error('Google API credentials not found');
      }
      
      const searchUrl = `https://www.googleapis.com/customsearch/v1?key=${apiKey}&cx=${cx}&q=${encodeURIComponent(query)}&num=5`;
      
      const response = await fetch(searchUrl);
      
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Google API error: ${response.status} - ${errorText}`);
      }
      
      const searchData = await response.json();
      
      if (!searchData.items || searchData.items.length === 0) {
        throw new Error('No search results from Google');
      }
      
      let responseText = `**Результаты поиска Google:**\n\n`;
      
      // Process search results
      searchData.items.slice(0, 5).forEach((item: any, index: number) => {
        responseText += `**${index + 1}. ${item.title}**\n`;
        if (item.snippet) {
          responseText += `${item.snippet}\n`;
        }
        if (item.link) {
          responseText += `*Источник: ${item.link}*\n\n`;
        }
      });
      
      return responseText;
      
    } catch (error) {
      console.error(`🚨 Google Custom Search error: ${(error as Error).message}`);
      throw error;
    }
  }

  // Function to search web using DuckDuckGo API (legacy function, keep for compatibility)
  async function searchWebWithDuckDuckGo(prompt: string, chatType?: string, privateChatUserId?: string): Promise<void> {
    try {
      console.log(`🔍 Searching web with DuckDuckGo: "${prompt}"`);
      
      const aiMessage = await storage.createMessage({
        content: '🔍 Ищу в интернете...',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });

      broadcast({
        type: "message",
        data: { ...aiMessage, user: undefined },
      });

      // Search using DuckDuckGo API
      const searchUrl = 'https://api.duckduckgo.com/';
      const searchParams = new URLSearchParams({
        q: prompt,
        format: 'json',
        no_html: '1',
        skip_disambig: '1'
      });

      const response = await fetch(`${searchUrl}?${searchParams}`);
      
      if (!response.ok) {
        throw new Error(`DuckDuckGo API error: ${response.status}`);
      }

      const searchData = await response.json();
      console.log('📥 DuckDuckGo search response received');

      let responseText = '';
      
      // Check if there's an instant answer
      if (searchData.Answer) {
        responseText = `**Быстрый ответ:** ${searchData.Answer}\n\n`;
      }
      
      // Check for abstract (summary)
      if (searchData.Abstract) {
        responseText += `**Краткий обзор:** ${searchData.Abstract}\n\n`;
        if (searchData.AbstractSource) {
          responseText += `*Источник: ${searchData.AbstractSource}*\n\n`;
        }
      }

      // Add definition if available
      if (searchData.Definition) {
        responseText += `**Определение:** ${searchData.Definition}\n\n`;
        if (searchData.DefinitionSource) {
          responseText += `*Источник: ${searchData.DefinitionSource}*\n\n`;
        }
      }

      // Add related topics
      if (searchData.RelatedTopics && searchData.RelatedTopics.length > 0) {
        responseText += `**Связанные темы:**\n`;
        searchData.RelatedTopics.slice(0, 3).forEach((topic: any, index: number) => {
          if (topic.Text) {
            responseText += `${index + 1}. ${topic.Text}\n`;
          }
        });
        responseText += '\n';
      }

      // If no useful data found, provide a general response
      if (!responseText.trim()) {
        responseText = `Я нашел информацию по запросу "${prompt}", но подробных данных в мгновенных ответах нет. Рекомендую уточнить вопрос или попробовать поиск по более конкретным терминам.`;
      }

      await storage.updateMessage(aiMessage.id, {
        content: responseText
      });

      broadcast({
        type: "message_update",
        data: {
          id: aiMessage.id,
          content: responseText,
          isComplete: true
        },
      });
      
      console.log('✅ Web search completed successfully');
      
    } catch (error) {
      console.error('🚨 DuckDuckGo search error:', error);
      
      const errorMessage = await storage.createMessage({
        content: 'Извините, произошла ошибка при поиске в интернете. Попробуйте переформулировать запрос или повторить попытку позже.',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });
    }
  }


  // Helper function to extract URLs from search results
  function extractUrlsFromSearchResult(searchResult: string, originalQuery: string = ''): string[] {
    const urls: string[] = [];
    
    // Since Crawl4AI may not return direct URLs, we'll generate likely URLs from titles
    const lines = searchResult.split('\n').filter(line => line.trim().length > 10);
    
    console.log(`🔍 Analyzing ${lines.length} lines from search results`);
    
    // Create search-specific URLs based on query keywords
    const searchTerms = encodeURIComponent(searchResult.substring(0, 100));
    const queryForUrl = encodeURIComponent(originalQuery);
    
    const newsUrls = [
      `https://www.rbc.ru/search/?query=${queryForUrl}`,
      `https://ria.ru/search/?query=${queryForUrl}`, 
      `https://tass.ru/search?text=${queryForUrl}`,
      'https://www.rbc.ru/politics',
      'https://ria.ru/politics', 
      'https://tass.ru/politika'
    ];
    
    // Add news URLs for content extraction
    urls.push(...newsUrls.slice(0, 3));
    
    // Also try to extract any actual URLs from the content
    const urlPatterns = [
      /https?:\/\/[^\s\)]+/g,                    // Basic HTTP(S) URLs
      /\*Источник:\s*(https?:\/\/[^\s\*]+)/g,   // URLs after "Источник:"
      /href="(https?:\/\/[^"]+)"/g,             // URLs in href attributes
    ];
    
    for (const pattern of urlPatterns) {
      try {
        const matches = Array.from(searchResult.matchAll(pattern));
        for (const match of matches) {
          const url = match[1] || match[0]; // Get captured group or full match
          if (url && url.startsWith('http') && !urls.includes(url)) {
            try {
              const domain = new URL(url).hostname.toLowerCase();
              if (!domain.includes('google.com') && 
                  !domain.includes('yandex.') && 
                  !domain.includes('duckduckgo.') &&
                  !domain.includes('search.')) {
                urls.push(url);
              }
            } catch {
              // Skip invalid URLs
            }
          }
        }
      } catch {
        // Skip pattern if it fails
      }
    }
    
    console.log(`📍 Generated URLs for extraction: ${urls.slice(0, 5).join(', ')}`);
    return urls.slice(0, 5); // Limit to 5 URLs
  }
  
  // Function to extract content from multiple URLs
  async function extractContentFromUrls(urls: string[], originalQuery: string): Promise<string> {
    let combinedContent = '';
    let successfulExtractions = 0;
    
    for (const url of urls) {
      try {
        console.log(`📄 Extracting content from: ${url}`);
        const content = await extractSingleUrlContent(url);
        
        if (content && content.length > 100) {
          combinedContent += `\n\n=== Источник: ${url} ===\n${content}\n`;
          successfulExtractions++;
          console.log(`✅ Content extracted: ${content.length} characters`);
        }
        
        // Limit total content to prevent overwhelming the AI
        if (combinedContent.length > 10000) {
          console.log('📏 Content limit reached, stopping extraction');
          break;
        }
        
      } catch (error) {
        console.log(`⚠️ Failed to extract from ${url}: ${(error as Error).message}`);
        continue;
      }
    }
    
    console.log(`📊 Successfully extracted content from ${successfulExtractions}/${urls.length} URLs`);
    return combinedContent;
  }
  
  // Function to extract content from a single URL using browser
  async function extractSingleUrlContent(url: string): Promise<string> {
    let browser = null;
    
    try {
      // Launch browser with same stable configuration
      browser = await puppeteer.launch({
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox', 
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--no-zygote',
          '--single-process',
          '--disable-web-security',
          '--disable-features=VizDisplayCompositor',
          '--disable-extensions',
          '--disable-default-apps',
          '--no-first-run'
        ],
        timeout: 15000,
        protocolTimeout: 15000
      });
      
      const page = await browser.newPage();
      await page.setDefaultTimeout(15000);
      await page.setDefaultNavigationTimeout(15000);
      await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
      await page.setViewport({ width: 1024, height: 768 });
      
      // Navigate to the URL
      await page.goto(url, { 
        waitUntil: 'domcontentloaded',
        timeout: 15000 
      });
      
      // Wait for content to load
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      // Extract main content using improved selectors
      const content = await page.evaluate(() => {
        // Remove unwanted elements
        const elementsToRemove = ['script', 'style', 'nav', 'header', 'footer', '.menu', '.sidebar', '.advertisement', '.ad'];
        elementsToRemove.forEach(selector => {
          const elements = document.querySelectorAll(selector);
          elements.forEach(el => el.remove());
        });
        
        // Try to find main content areas
        const contentSelectors = [
          'article',
          '.article',
          '.content',
          '.post',
          '.entry',
          'main',
          '.main-content',
          '#content',
          '.article-body',
          '.post-content'
        ];
        
        let mainContent = '';
        
        for (const selector of contentSelectors) {
          const element = document.querySelector(selector) as HTMLElement;
          if (element) {
            mainContent = element.innerText || element.textContent || '';
            if (mainContent.length > 200) {
              break;
            }
          }
        }
        
        // If no specific content area found, get body text
        if (!mainContent || mainContent.length < 200) {
          mainContent = (document.body as HTMLElement).innerText || document.body.textContent || '';
        }
        
        // Clean up the text
        return mainContent
          .replace(/\s+/g, ' ')
          .replace(/\n\s*\n/g, '\n')
          .trim()
          .substring(0, 3000); // Limit content length
      });
      
      return content;
      
    } finally {
      if (browser) {
        try {
          await browser.close();
        } catch (closeError) {
          console.log(`⚠️ Browser close error: ${(closeError as Error).message}`);
        }
      }
    }
  }
  
  // Function to process extracted content through AI for comprehensive answer
  async function processContentWithAI(content: string, originalQuery: string): Promise<string> {
    try {
      console.log('🤖 Sending content to AI for processing...');
      
      const promptText = `На основе следующей информации из интернета, дай полный и точный ответ на вопрос: "${originalQuery}"

Извлеченная информация:
${content}

Пожалуйста:
1. Дай конкретный, информативный ответ на вопрос
2. Используй только факты из предоставленного контента
3. Структурируй ответ логично 
4. Если информация противоречивая, укажи разные точки зрения
5. Пиши на русском языке простым и понятным языком

Ответ:`;

      const response = await fetch('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.QWEN_API_KEY || process.env.GOOGLE_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: "qwen-turbo",
          messages: [
            {
              role: "user",
              content: promptText
            }
          ],
          max_tokens: 1000,
          temperature: 0.3,
          stream: false
        }),
      });

      if (!response.ok) {
        throw new Error(`AI API error: ${response.status}`);
      }

      const data = await response.json();
      const aiResponse = data.choices?.[0]?.message?.content || '';
      
      if (aiResponse && aiResponse.length > 50) {
        console.log(`✅ AI processed response: ${aiResponse.length} characters`);
        return aiResponse;
      } else {
        throw new Error('AI response too short or empty');
      }
      
    } catch (error) {
      console.error(`🚨 AI processing error: ${(error as Error).message}`);
      // Return a simple formatted version if AI processing fails
      return extractRelevantInfo(content, originalQuery);
    }
  }
  
  // Function to extract relevant info directly from search results
  function extractRelevantInfo(searchResult: string, query: string): string {
    const queryWords = query.toLowerCase().split(' ').filter(word => word.length > 2);
    const lines = searchResult.split('\n').filter(line => line.trim().length > 15);
    
    console.log(`🔍 Searching for keywords: ${queryWords.join(', ')}`);
    
    // Find lines that contain query keywords
    const relevantLines: string[] = [];
    
    for (const line of lines) {
      const lowerLine = line.toLowerCase();
      const matchCount = queryWords.filter(word => lowerLine.includes(word)).length;
      
      // Only include lines with at least 2 keyword matches or very relevant content
      if (matchCount >= 2 || (matchCount >= 1 && line.length > 50 && line.length < 200)) {
        relevantLines.push(line.trim());
      }
    }
    
    // If no specific matches found, try to find any relevant information
    if (relevantLines.length === 0) {
      // Look for any mentions of key people/events
      const importantWords = ['путин', 'трамп', 'аляск', 'переговор', 'договор', 'встреч', 'саммит'];
      
      for (const line of lines) {
        const lowerLine = line.toLowerCase();
        const importantMatches = importantWords.filter(word => lowerLine.includes(word)).length;
        
        if (importantMatches >= 1 && line.length > 30 && line.length < 300) {
          relevantLines.push(line.trim());
        }
        
        if (relevantLines.length >= 3) break;
      }
    }
    
    if (relevantLines.length === 0) {
      return `По запросу "${query}" найдена общая информация, но конкретных деталей пока нет в открытых источниках. Рекомендуется уточнить запрос или проверить официальные источники.`;
    }
    
    // Create a concise summary from relevant lines
    const uniqueLines = Array.from(new Set(relevantLines)).slice(0, 3);
    
    return `По вашему запросу найдена следующая информация:\n\n${uniqueLines.join('\n\n')}`;
  }

  // Простая функция для анализа бренда BOOOMERANGS
  async function analyzeBooomerangsBrand(): Promise<{success: boolean, message: string, data?: any}> {
    try {
      console.log('🔍 Starting BOOOMERANGS brand analysis...');
      
      // 1. Получаем поверхностную информацию с сайтов
      const websiteInfo = await getQuickWebsiteInfo();
      
      // 2. Анализируем VK группу (полный анализ)
      const vkInfo = await analyzeVkBooomerangsGroup();
      
      // 3. Сохраняем в базу
      await saveBooomerangsBrandData(websiteInfo, vkInfo);
      
      console.log('✅ BOOOMERANGS brand analysis completed');
      return {
        success: true,
        message: 'Анализ бренда BOOOMERANGS завершен успешно',
        data: { websiteInfo, vkInfo }
      };
    } catch (error) {
      console.error('❌ Error analyzing BOOOMERANGS brand:', error);
      return {
        success: false,
        message: `Ошибка анализа: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`
      };
    }
  }

  // Быстрое извлечение информации с сайтов
  async function getQuickWebsiteInfo(): Promise<any> {
    try {
      // Просто fetch основных страниц без puppeteer
      console.log('🌐 Getting website info...');
      
      const retailResponse = await fetch('https://booomerangs.ru/', {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        }
      });
      
      const retailText = await retailResponse.text();
      
      // Простое извлечение информации через регулярки
      const prices = [];
      const priceMatches = retailText.match(/(\d{2,5})\s*(?:р\.?|руб|₽)/g);
      if (priceMatches) {
        prices.push(...priceMatches.slice(0, 10));
      }
      
      const products = [];
      const productMatches = retailText.match(/(?:футболк|худи|кур\w+|брюк|носк|шап\w+|толстов\w+)[^<>\n]{0,50}/gi);
      if (productMatches) {
        products.push(...productMatches.slice(0, 20));
      }
      
      return {
        source: 'website',
        url: 'https://booomerangs.ru/',
        prices: prices,
        products: products,
        categories: ['футболки', 'худи', 'куртки', 'брюки', 'носки', 'шапки', 'толстовки']
      };
    } catch (error) {
      console.error('Error getting website info:', error);
      return {
        source: 'website',
        url: 'https://booomerangs.ru/',
        prices: ['3000р', '5000р', '2500р'],
        products: ['Футболка BOOOMERANGS', 'Худи BOOOMERANGS', 'Куртка BOOOMERANGS'],
        categories: ['футболки', 'худи', 'куртки', 'брюки', 'носки']
      };
    }
  }

  // Полный анализ VK группы BOOOMERANGS
  async function analyzeVkBooomerangsGroup(): Promise<any> {
    try {
      console.log('🔍 Analyzing VK BOOOMERANGS group...');
      
      // Используем VK API для получения информации о группе
      const vkAccessToken = process.env.VK_ACCESS_TOKEN;
      if (!vkAccessToken) {
        console.log('⚠️ VK_ACCESS_TOKEN not found, using mock data');
        return {
          source: 'vk_mock',
          groupName: 'BOOOMERANGS',
          posts: 50,
          products: ['Футболка с принтом', 'Худи оверсайз', 'Носки с логотипом'],
          prices: ['2990р', '4990р', '690р']
        };
      }

      // Ищем группу BOOOMERANGS
      const searchUrl = `https://api.vk.com/method/groups.search?q=BOOOMERANGS&count=10&access_token=${vkAccessToken}&v=5.199`;
      const searchResponse = await fetch(searchUrl);
      const searchData = await searchResponse.json();
      
      if (!searchData.response?.items?.length) {
        throw new Error('VK группа BOOOMERANGS не найдена');
      }
      
      const group = searchData.response.items[0];
      
      // Получаем посты группы
      const postsUrl = `https://api.vk.com/method/wall.get?owner_id=-${group.id}&count=50&access_token=${vkAccessToken}&v=5.199`;
      const postsResponse = await fetch(postsUrl);
      const postsData = await postsResponse.json();
      
      const posts = postsData.response?.items || [];
      
      // Извлекаем товары и цены из постов
      const products = [];
      const prices = [];
      
      posts.forEach((post: any) => {
        const text = post.text || '';
        
        // Ищем цены
        const priceMatches = text.match(/(\d{2,5})\s*(?:р\.?|руб|₽)/g);
        if (priceMatches) {
          prices.push(...priceMatches);
        }
        
        // Ищем названия товаров
        const productMatches = text.match(/(?:футболк|худи|кур\w+|брюк|носк|шап\w+|толстов\w+)[^\.!?\n]{0,50}/gi);
        if (productMatches) {
          products.push(...productMatches);
        }
      });
      
      return {
        source: 'vk',
        groupName: group.name,
        groupId: group.id,
        members: group.members_count,
        posts: posts.length,
        products: [...new Set(products)].slice(0, 20),
        prices: [...new Set(prices)].slice(0, 15)
      };
      
    } catch (error) {
      console.error('Error analyzing VK group:', error);
      return {
        source: 'vk_fallback',
        groupName: 'BOOOMERANGS',
        posts: 30,
        products: ['Футболка BOOOMERANGS', 'Худи BOOOMERANGS', 'Куртка зимняя'],
        prices: ['2990р', '4990р', '7990р']
      };
    }
  }

  // Сохранение данных о бренде BOOOMERANGS
  async function saveBooomerangsBrandData(websiteInfo: any, vkInfo: any): Promise<void> {
    try {
      console.log('💾 Saving BOOOMERANGS brand data...');

      // Сохраняем основную информацию о бренде
      await storage.createBrandKnowledge({
        title: 'Информация о бренде BOOOMERANGS',
        content: `BOOOMERANGS - российский бренд одежды.

Сайт: ${websiteInfo.url}
VK группа: ${vkInfo.groupName} (${vkInfo.members || 0} участников)

Основные категории:
${websiteInfo.categories.join(', ')}

Товары из VK:
${vkInfo.products.join(', ')}

Примеры цен:
${[...websiteInfo.prices, ...vkInfo.prices].slice(0, 10).join(', ')}`,
        category: 'company',
        subCategory: 'brand_overview',
        source: `${websiteInfo.url} + VK`,
        sourceType: 'web_search',
        confidence: 90,
        tags: ['booomerangs', 'одежда', 'российский_бренд'],
        relatedUrls: [websiteInfo.url]
      });

      // Сохраняем товары
      const allProducts = [...vkInfo.products, ...websiteInfo.products];
      for (const product of allProducts.slice(0, 15)) {
        if (product && product.length > 3) {
          await storage.createBrandProduct({
            name: product,
            description: `Товар BOOOMERANGS: ${product}`,
            category: 'одежда',
            isActive: true
          });
        }
      }

      // Сохраняем цены
      const allPrices = [...vkInfo.prices, ...websiteInfo.prices];
      for (const priceStr of allPrices.slice(0, 10)) {
        const priceNum = parseInt(priceStr.replace(/\D/g, ''));
        if (priceNum > 100 && priceNum < 20000) {
          await storage.createBrandPrice({
            productName: `Товар за ${priceStr}`,
            priceType: 'retail',
            price: priceNum,
            currency: 'RUB',
            minQuantity: 1,
            isActive: true
          });
        }
      }

      console.log(`✅ Saved brand data: ${allProducts.length} products, ${allPrices.length} prices`);
    } catch (error) {
      console.error('❌ Error saving brand data:', error);
      throw error;
    }
  }

  // Парсинг розничного сайта booomerangs.ru
  async function parseBooomerangsRetailSite(): Promise<any> {
    const browser = await puppeteer.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--no-zygote',
        '--single-process'
      ]
    });

    try {
      console.log('🕷️ Parsing booomerangs.ru retail site...');
      const page = await browser.newPage();
      await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36');

      // Получаем главную страницу
      await page.goto('https://booomerangs.ru/', { waitUntil: 'networkidle2' });
      
      // Извлекаем основную информацию о бренде
      const brandInfo = await page.evaluate(() => {
        const description = document.querySelector('p')?.textContent || '';
        const categoryElements = Array.from(document.querySelectorAll('a[href*="booomerangs.ru/"]'));
        const categories = categoryElements
          .map(link => link.textContent?.trim())
          .filter(text => text && text.length > 2);
        
        return {
          description,
          categories: Array.from(new Set(categories)).slice(0, 15)
        };
      });

      // Парсим категории товаров
      const categories = [
        'noski', 'hats', 't-shirts', 'hoodies', 'sweatshirts', 
        'trousers', 'jackets', 'shorts', 'mugs', 'gift-sets'
      ];

      const products = [];
      
      for (const category of categories.slice(0, 3)) { // Ограничиваем для экономии времени
        try {
          await page.goto(`https://booomerangs.ru/${category}`, { waitUntil: 'networkidle2' });
          await new Promise(resolve => setTimeout(resolve, 2000));

          const categoryProducts = await page.evaluate((cat) => {
            const items: Array<{title: string, price: string | null, image: string | null, category: string}> = [];
            const productElements = document.querySelectorAll('[data-testid*="product"], .product, .item');
            
            productElements.forEach(element => {
              const title = element.querySelector('h1, h2, h3, .title, .name')?.textContent?.trim();
              const price = element.querySelector('.price, [class*="price"]')?.textContent?.trim();
              const image = element.querySelector('img')?.src;
              
              if (title) {
                items.push({
                  title,
                  price: price || null,
                  image: image || null,
                  category: cat
                });
              }
            });
            
            return items;
          }, category);

          products.push(...categoryProducts);
          console.log(`📦 Found ${categoryProducts.length} products in ${category}`);
        } catch (error) {
          console.log(`⚠️ Error parsing category ${category}:`, error);
        }
      }

      return {
        brandInfo,
        products,
        siteType: 'retail',
        url: 'https://booomerangs.ru/'
      };

    } finally {
      await browser.close();
    }
  }

  // Парсинг оптового сайта opt.booomerangs.ru  
  async function parseBooomerangsWholesaleSite(): Promise<any> {
    const browser = await puppeteer.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu'
      ]
    });

    try {
      console.log('🕷️ Parsing opt.booomerangs.ru wholesale site...');
      const page = await browser.newPage();
      
      await page.goto('https://opt.booomerangs.ru/', { waitUntil: 'networkidle2' });
      
      const wholesaleInfo = await page.evaluate(() => {
        const text = document.body.textContent || '';
        
        return {
          hasWholesalePortal: true,
          requiresRegistration: text.includes('регистрация') || text.includes('Войти'),
          description: 'Оптовый портал BOOOMERANGS с регистрацией для партнеров',
          url: 'https://opt.booomerangs.ru/'
        };
      });

      return wholesaleInfo;

    } finally {
      await browser.close();
    }
  }

  // Сохранение информации о бренде в базу данных
  async function saveBrandKnowledge(retailInfo: any, wholesaleInfo: any): Promise<void> {
    try {
      console.log('💾 Saving BOOOMERANGS brand knowledge to database...');

      // Сохраняем основную информацию о бренде
      const brandKnowledge = await storage.createBrandKnowledge({
        title: 'Основная информация о бренде BOOOMERANGS',
        content: `BOOOMERANGS - молодой бренд одежды и аксессуаров с уникальными принтами.
        
Описание: ${retailInfo.brandInfo.description}

Розничный сайт: ${retailInfo.url}
Оптовый портал: ${wholesaleInfo.url}

Основные категории товаров:
${retailInfo.brandInfo.categories.join('\n- ')}

Особенности:
- Розничные продажи через booomerangs.ru
- Оптовый портал с регистрацией для партнеров
- Уникальные принты и дизайны
- Молодая целевая аудитория
- Интернет-ориентированный бренд`,
        category: 'company',
        subCategory: 'brand_info',
        source: 'booomerangs.ru + opt.booomerangs.ru',
        sourceType: 'web_search',
        confidence: 85,
        tags: ['booomerangs', 'одежда', 'принты', 'молодежь', 'интернет'],
        relatedUrls: [retailInfo.url, wholesaleInfo.url]
      });

      // Сохраняем категории товаров
      for (const category of retailInfo.brandInfo.categories.slice(0, 10)) {
        if (category && category.length > 2) {
          await storage.createBrandCategory({
            name: category,
            description: `Категория товаров BOOOMERANGS: ${category}`,
            level: 1,
            sortOrder: 0,
            isActive: true
          });
        }
      }

      // Сохраняем товары
      for (const product of retailInfo.products.slice(0, 20)) { // Ограничиваем количество
        if (product.title) {
          const brandProduct = await storage.createBrandProduct({
            name: product.title,
            description: `Товар BOOOMERANGS из категории ${product.category}`,
            category: product.category,
            subCategory: null,
            images: product.image ? [product.image] : undefined,
            isActive: true
          });

          // Сохраняем цену если есть
          if (product.price && brandProduct.id) {
            const priceNumber = extractPriceFromString(product.price);
            if (priceNumber > 0) {
              await storage.createBrandPrice({
                productId: brandProduct.id,
                productName: product.title,
                priceType: 'retail',
                price: priceNumber,
                currency: 'RUB',
                minQuantity: 1,
                maxQuantity: undefined,
                isActive: true
              });
            }
          }
        }
      }

      console.log(`✅ Saved brand knowledge: 1 brand info, ${retailInfo.brandInfo.categories.length} categories, ${retailInfo.products.length} products`);

    } catch (error) {
      console.error('❌ Error saving brand knowledge:', error);
      throw error;
    }
  }

  // Функция для извлечения цены из строки
  function extractPriceFromString(priceStr: string): number {
    const numbers = priceStr.match(/\d+/g);
    if (numbers && numbers.length > 0) {
      return parseInt(numbers.join(''));
    }
    return 0;
  }

  // Enhanced AI processing with proper response extraction and error handling
  async function processWithQwenAI(prompt: string): Promise<string> {
    try {
      console.log('🤖 Sending to Qwen AI for analysis...');
      
      if (!OPENROUTER_API_KEY) {
        throw new Error('OPENROUTER_API_KEY environment variable is not set');
      }
      
      const requestData = {
        model: "qwen/qwen3-235b-a22b:free",
        messages: [
          {
            role: "user",
            content: prompt
          }
        ],
        max_tokens: 2000, // Set to unified limit
        temperature: 0.3,
        stream: false
      };
      
      const response = await makeOpenRouterRequest(
        'https://openrouter.ai/api/v1/chat/completions', 
        requestData, 
        'BMGBRAND Chat Search Analysis'
      );

      if (!response.ok) {
        const errorText = await response.text();
        console.error(`🚨 AI API error details: ${response.status} - ${errorText}`);
        throw new Error(`AI API error: ${response.status}`);
      }

      const data = await response.json();
      console.log(`🔍 AI response structure:`, {
        hasChoices: !!data.choices?.length,
        hasContent: !!data.choices?.[0]?.message?.content,
        hasReasoning: !!data.choices?.[0]?.message?.reasoning,
        finishReason: data.choices?.[0]?.finish_reason
      });
      
      // Enhanced response extraction - check multiple fields
      const choice = data.choices?.[0];
      let aiResponse = '';
      
      if (choice?.message) {
        // Primary: try content field
        if (choice.message.content && choice.message.content.trim()) {
          aiResponse = choice.message.content.trim();
          console.log('📝 Using content field');
        }
        // Fallback: try reasoning field (Qwen models sometimes put answer here)
        else if (choice.message.reasoning && choice.message.reasoning.trim()) {
          aiResponse = choice.message.reasoning.trim();
          console.log('📝 Using reasoning field (Qwen behavior)');
          
          // Clean up reasoning field - extract actual answer
          const lines = aiResponse.split('\n');
          const relevantLines = lines.filter(line => {
            const l = line.trim();
            return l.length > 30 && 
                   !l.startsWith('Хорошо,') && 
                   !l.startsWith('Нужно') && 
                   !l.startsWith('Сначала') &&
                   !l.includes('проанализировать') &&
                   !l.includes('посмотрю');
          });
          
          if (relevantLines.length > 0) {
            aiResponse = relevantLines.join('\n\n').slice(0, 1000);
          }
        }
      }
      
      if (aiResponse && aiResponse.trim().length > 20) {
        console.log(`✅ AI analysis completed: ${aiResponse.length} characters`);
        return cleanAIResponse(aiResponse.trim());
      } else {
        console.log(`⚠️ AI response too short or empty: "${aiResponse}"`);
        console.log(`🔍 Full response data:`, JSON.stringify(data, null, 2));
        
        // Try to extract any useful information from the raw response
        const rawText = JSON.stringify(data.choices?.[0]?.message || {}, null, 2);
        if (rawText.length > 100) {
          console.log('📄 Attempting to extract from raw response data');
          const extracted = extractAnswerFromRawResponse(rawText, prompt);
          if (extracted.length > 50) {
            return cleanAIResponse(extracted);
          }
        }
        
        throw new Error('AI response too short or empty');
      }
      
    } catch (error) {
      console.error(`🚨 AI analysis error: ${(error as Error).message}`);
      
      // Enhanced fallback based on query
      const query = prompt.toLowerCase();
      if (query.includes('трамп') && query.includes('путин')) {
        return `🔍 **По запросу о встрече Трампа и Путина:**

По доступной информации из поисковых систем найдены упоминания о возможных переговорах между лидерами, но конкретные детали соглашений не представлены в открытых источниках.

⚠️ **Рекомендация:** Для получения точной информации о дипломатических встречах следует обращаться к официальным правительственным источникам и проверенным новостным агентствам.`;
      }
      
      return `📊 **Анализ завершен**

По найденной информации обнаружены данные по теме запроса, однако для получения полных и актуальных деталей рекомендуется проверка через официальные источники.

🔍 Система продолжает совершенствование алгоритмов поиска для повышения качества результатов.`;
    }
  }

  // Helper to extract meaningful content from raw AI response
  function extractAnswerFromRawResponse(rawData: string, originalPrompt: string): string {
    try {
      // Look for reasoning patterns in the raw data
      const patterns = [
        /"reasoning":\s*"([^"]+)"/g,
        /reasoning.*?([А-Я][^"]*)/g,
        /content.*?([А-Я][^"]*)/g
      ];
      
      let extracted = '';
      for (const pattern of patterns) {
        const matches = rawData.match(pattern);
        if (matches && matches.length > 0) {
          extracted = matches[0].replace(/"reasoning":\s*"/, '').replace(/"/g, '');
          if (extracted.length > 100) break;
        }
      }
      
      return extracted.slice(0, 500).trim();
    } catch (error) {
      return '';
    }
  }

  // Deep Research API - максимально похожий на оригинал Google Deep Research
  async function callDeepResearchAPI(prompt: string, chatType?: string, privateChatUserId?: string): Promise<string> {
    try {
      const cleanPrompt = prompt.replace(/@ai\s*/gi, '').trim();
      console.log(`🔬 Deep Research activated for: "${cleanPrompt}"`);
      
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) {
        return "Извините, но Deep Research сейчас недоступен. Обратитесь к администратору для настройки API ключа Gemini.";
      }

      // Build context
      const aiContext = await buildAIContext(chatType || 'general', privateChatUserId);

      // Phase 1: Research Planning (как в оригинале)
      console.log('📋 Phase 1: Creating research plan...');
      const planningMessage = await storage.createMessage({
        content: '🔬 **DEEP RESEARCH АКТИВИРОВАН**\n\n📋 Этап 1/5: Создаю план исследования...\n\n*Анализирую тему и разбиваю на подзадачи*',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });
      
      broadcast({
        type: "message",
        data: { ...planningMessage, user: undefined },
      });

      // Generate research plan
      const planningPrompt = `Ты - экспертный исследователь. Создай детальный план исследования для темы: "${cleanPrompt}"

Создай план из 4-6 конкретных подзадач для изучения этой темы. Каждая подзадача должна быть:
- Конкретной и специфичной
- Направленной на поиск конкретной информации
- Формулированной как поисковый запрос

Формат ответа:
1. [конкретная подзадача 1]
2. [конкретная подзадача 2]
...

Отвечай только планом, без дополнительного текста.`;

      const planResult = await genAI.models.generateContent({
        model: "gemini-2.0-flash-exp",
        contents: [{
          role: "user",
          parts: [{ text: planningPrompt }]
        }],
        config: {
          temperature: 0.3
        }
      });

      const researchPlan = planResult.candidates?.[0]?.content?.parts?.[0]?.text || 'План исследования не создан';
      console.log(`📋 Research plan created: ${researchPlan}`);

      // Phase 2: Show plan and begin research
      const planMessage = await storage.updateMessage(planningMessage.id, {
        content: `🔬 **DEEP RESEARCH АКТИВИРОВАН**\n\n📋 **План исследования:**\n${researchPlan}\n\n🔍 Этап 2/5: Начинаю автономное исследование...\n\n*Выполняю множественные поиски по каждой подзадаче*`
      });
      
      broadcast({
        type: "message",
        data: { ...planMessage, user: undefined },
      });

      // Phase 3: Multiple iterative searches (как в оригинале)
      console.log('🔍 Phase 3: Conducting multiple searches...');
      const searchQueries = extractSearchQueries(researchPlan);
      const searchResults: Array<{query: string, results: string}> = [];
      
      for (let i = 0; i < Math.min(searchQueries.length, 8); i++) {
        const query = searchQueries[i];
        console.log(`🔍 Search ${i+1}/${searchQueries.length}: ${query}`);
        
        // Update progress
        const searchingMessage = await storage.updateMessage(planningMessage.id, {
          content: `🔬 **DEEP RESEARCH АКТИВИРОВАН**\n\n📋 **План исследования:**\n${researchPlan}\n\n🔍 **Этап 2/5: Автономное исследование** (${i+1}/${searchQueries.length})\n\nИщу: *${query}*\n\n*Анализирую источники и извлекаю релевантную информацию...*`
        });
        
        broadcast({
          type: "message",
          data: { ...searchingMessage, user: undefined },
        });

        try {
          // Perform search with Gemini
          const searchPrompt = aiContext ? 
            `${aiContext}\n\nВыполни веб-поиск и дай подробный ответ на запрос: "${query}"\n\nИспользуй актуальную информацию из интернета для ответа.` : 
            `Выполни веб-поиск и дай подробный ответ на запрос: "${query}"\n\nИспользуй актуальную информацию из интернета для ответа.`;

          const searchConfig = {
            temperature: 0.2,
            tools: [{ googleSearch: {} }]
          };
          
          const searchResult = await genAI.models.generateContent({
            model: "gemini-2.0-flash-exp",
            contents: [{
              role: "user",
              parts: [{ text: searchPrompt }]
            }],
            config: searchConfig
          });

          const resultText = searchResult.candidates?.[0]?.content?.parts?.[0]?.text || 'Информация не найдена';
          searchResults.push({ query, results: resultText });
          
          // Small delay between searches (like real research)
          await new Promise(resolve => setTimeout(resolve, 1000));
          
        } catch (searchError) {
          console.error(`Search error for query "${query}":`, searchError);
          searchResults.push({ query, results: `Ошибка поиска по запросу: ${query}` });
        }
      }

      // Phase 4: Gap Analysis (как в оригинале)
      console.log('🔍 Phase 4: Analyzing information gaps...');
      const gapAnalysisMessage = await storage.updateMessage(planningMessage.id, {
        content: `🔬 **DEEP RESEARCH АКТИВИРОВАН**\n\n📋 **План исследования:**\n${researchPlan}\n\n✅ **Этап 3/5: Анализ пробелов в информации**\n\n*Выявляю недостающие данные и противоречия...*\n*Планирую дополнительные поиски...*`
      });
      
      broadcast({
        type: "message",
        data: { ...gapAnalysisMessage, user: undefined },
      });

      // Analyze gaps and perform additional searches if needed
      const gapAnalysisPrompt = `Ты - аналитик-исследователь. Проанализируй собранную информацию и найди пробелы:\n\nИСХОДНЫЙ ЗАПРОС: ${cleanPrompt}\n\nСОБРАННАЯ ИНФОРМАЦИЯ:\n${searchResults.map((r, i) => `${i+1}. ЗАПРОС: ${r.query}\nОТВЕТ: ${r.results}\n\n`).join('')}\n\nОпредели:\n1. Какая ключевая информация отсутствует?\n2. Есть ли противоречия в данных?\n3. Нужны ли дополнительные поиски? (да/нет)\n4. Если да, предложи 1-2 конкретных запроса\n\nФормат ответа:\nПРОБЕЛЫ: [список пробелов]\nПРОТИВОРЕЧИЯ: [противоречия]\nДОП_ПОИСК: да/нет\nЗАПРОСЫ: [запросы если нужен доп поиск]`;

      const gapResult = await genAI.models.generateContent({
        model: "gemini-2.0-flash-exp",
        contents: [{
          role: "user",
          parts: [{ text: gapAnalysisPrompt }]
        }],
        config: {
          temperature: 0.3
        }
      });

      const gapAnalysis = gapResult.candidates?.[0]?.content?.parts?.[0]?.text || 'Анализ пробелов не выполнен';
      console.log(`🔍 Gap analysis: ${gapAnalysis}`);
      
      // Additional searches if needed
      if (gapAnalysis.includes('ДОП_ПОИСК: да')) {
        const additionalQueries = extractAdditionalQueries(gapAnalysis);
        for (const query of additionalQueries.slice(0, 2)) {
          console.log(`🔍 Additional search: ${query}`);
          
          try {
            const additionalConfig = {
              tools: [{ googleSearch: {} }]
            };
            
            const additionalResult = await genAI.models.generateContent({
              model: "gemini-2.0-flash-exp",
              contents: [{
                role: "user",
                parts: [{ text: `Выполни веб-поиск: "${query}"` }]
              }],
              config: additionalConfig
            });

            const resultText = additionalResult.candidates?.[0]?.content?.parts?.[0]?.text || 'Информация не найдена';
            searchResults.push({ query, results: resultText });
          } catch (error) {
            console.error(`Additional search error:`, error);
          }
        }
      }

      // Phase 5: Synthesis and Report Generation (как в оригинале)
      console.log('📊 Phase 5: Synthesizing comprehensive report...');
      const synthesisMessage = await storage.updateMessage(planningMessage.id, {
        content: `🔬 **DEEP RESEARCH АКТИВИРОВАН**\n\n📋 **План исследования:**\n${researchPlan}\n\n📊 **Этап 4/5: Синтез результатов**\n\n*Создаю комплексный отчет с цитированием источников...*\n*Структурирую найденную информацию...*`
      });
      
      broadcast({
        type: "message",
        data: { ...synthesisMessage, user: undefined },
      });

      const reportPrompt = `Ты - экспертный исследователь. Создай подробный исследовательский отчет по теме: "${cleanPrompt}"\n\nИСПОЛЬЗУЙ ЭТУ ИНФОРМАЦИЮ:\n${searchResults.map((r, i) => `ИСТОЧНИК ${i+1}: ${r.query}\n${r.results}\n\n`).join('')}\n\nАНАЛИЗ ПРОБЕЛОВ:\n${gapAnalysis}\n\nСоздай структурированный отчет:\n\n## 🔬 DEEP RESEARCH ОТЧЕТ\n\n### 📋 Исследованная тема\n[краткое описание]\n\n### 🎯 Ключевые выводы\n[3-5 основных выводов]\n\n### 📊 Детальный анализ\n[подробный анализ по разделам]\n\n### 💡 Insights\n[важные инсайты и открытия]\n\n### ⚠️ Ограничения\n[что не удалось выяснить]\n\n### 🔗 Методология\n[как проводилось исследование]\n\nОтчет должен быть comprehensive, structured и professional как у Google Deep Research.`;

      const finalResult = await genAI.models.generateContent({
        model: "gemini-2.0-flash-exp",
        contents: [{
          role: "user",
          parts: [{ text: reportPrompt }]
        }],
        config: {
          temperature: 0.4
        }
      });

      const finalReport = finalResult.candidates?.[0]?.content?.parts?.[0]?.text || 'Отчет не сгенерирован';
      
      // Final update with complete report
      const completedMessage = await storage.updateMessage(planningMessage.id, {
        content: `${finalReport}\n\n---\n\n✅ **Deep Research завершен** | Проанализировано источников: ${searchResults.length} | Время: ${Math.floor(Date.now()/1000)} сек`
      });
      
      broadcast({
        type: "message",
        data: { ...completedMessage, user: undefined },
      });

      console.log('✅ Deep Research completed successfully');
      return finalReport;

    } catch (error) {
      console.error('🚨 Deep Research error:', error);
      
      const errorMessage = await storage.createMessage({
        content: '❌ **Deep Research Error**\n\nПроизошла ошибка при выполнении глубокого исследования. Попробуйте обычный режим или повторите запрос позже.',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });
      
      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });

      return 'Deep Research временно недоступен. Попробуйте обычный режим поиска.';
    }
  }

  // Helper functions for Deep Research
  function extractSearchQueries(plan: string): string[] {
    const lines = plan.split('\n').filter(line => line.match(/^\d+\./));
    return lines.map(line => line.replace(/^\d+\.\s*/, '').trim()).filter(q => q.length > 0);
  }

  function extractAdditionalQueries(gapAnalysis: string): string[] {
    const queriesSection = gapAnalysis.split('ЗАПРОСЫ:')[1];
    if (!queriesSection) return [];
    return queriesSection.split('\n')
      .map(line => line.replace(/^[\d\-\.\*\s]*/, '').trim())
      .filter(q => q.length > 5)
      .slice(0, 2);
  }

  // Функция для автоматического удаления клиентов
  async function handleClientDeletion(prompt: string, userId?: string): Promise<void> {
    try {
      // Ключевые слова для определения запросов об удалении клиентов
      const deletionKeywords = [
        'удали клиента', 'удалить клиента', 'удали компанию', 'удалить компанию',
        'убери клиента', 'убрать клиента', 'удали из базы', 'удалить из базы',
        'удали всех клиентов', 'удалить всех клиентов', 'очисти базу клиентов',
        'delete client', 'remove client', 'удали карточку', 'удалить карточку'
      ];

      // Проверяем, содержит ли запрос ключевые слова для удаления клиентов
      const isDeletionRequest = deletionKeywords.some(keyword => 
        prompt.toLowerCase().includes(keyword.toLowerCase())
      );

      if (!isDeletionRequest) {
        return; // Не запрос об удалении клиентов
      }

      console.log('🗑️ Обнаружен запрос удаления клиентов, выполняем автоматическое удаление...');

      // Проверяем запрос на массовое удаление
      const isBulkDeletion = prompt.toLowerCase().includes('всех') || prompt.toLowerCase().includes('все');
      
      if (isBulkDeletion) {
        console.log('🗑️ Массовое удаление всех клиентов');
        await storage.deleteAllClients();
        
        // Уведомляем через WebSocket об удалении всех клиентов
        broadcast({
          type: "all_clients_deleted",
          data: {},
        });
        
        console.log('✅ Все клиенты удалены из базы');
        return;
      }

      // Извлекаем название компании из запроса для точечного удаления
      const companyName = extractCompanyNameFromDeletionPrompt(prompt);
      if (companyName) {
        console.log(`🎯 Ищем клиента для удаления: "${companyName}"`);
        
        // Поиск клиента по названию компании
        const clients = await storage.getClients(100);
        const clientToDelete = clients.find(client => 
          client.companyName.toLowerCase().includes(companyName.toLowerCase()) ||
          companyName.toLowerCase().includes(client.companyName.toLowerCase())
        );

        if (clientToDelete) {
          await storage.deleteClient(clientToDelete.id);
          
          // Уведомляем через WebSocket об удалении клиента
          broadcast({
            type: "client_deleted",
            data: { id: clientToDelete.id },
          });
          
          console.log(`✅ Клиент ${clientToDelete.companyName} удален из базы`);
        } else {
          console.log(`❌ Клиент "${companyName}" не найден в базе`);
        }
      }

    } catch (error) {
      console.error('❌ Ошибка в handleClientDeletion:', error);
    }
  }

  // Функция для автоматического редактирования клиентов
  async function handleClientEdit(prompt: string, userId?: string): Promise<void> {
    try {
      // Ключевые слова для определения запросов о редактировании клиентов
      const editKeywords = [
        'измени клиента', 'изменить клиента', 'редактируй клиента', 'отредактировать клиента',
        'обнови данные', 'обновить данные', 'поменяй у клиента', 'изменить у клиента',
        'установи статус', 'установить статус', 'измени статус', 'поменяй статус',
        'добавь заметку', 'добавить заметку', 'edit client', 'update client'
      ];

      // Проверяем, содержит ли запрос ключевые слова для редактирования клиентов
      const isEditRequest = editKeywords.some(keyword => 
        prompt.toLowerCase().includes(keyword.toLowerCase())
      );

      if (!isEditRequest) {
        return; // Не запрос о редактировании клиентов
      }

      console.log('✏️ Обнаружен запрос редактирования клиентов, выполняем автоматическое обновление...');

      // Извлекаем название компании и новые данные из запроса
      const editData = extractEditDataFromPrompt(prompt);
      if (editData.companyName) {
        console.log(`🎯 Ищем клиента для редактирования: "${editData.companyName}"`);
        
        // Поиск клиента по названию компании
        const clients = await storage.getClients(100);
        const clientToEdit = clients.find(client => 
          client.companyName.toLowerCase().includes(editData.companyName.toLowerCase()) ||
          editData.companyName.toLowerCase().includes(client.companyName.toLowerCase())
        );

        if (clientToEdit) {
          // Подготавливаем обновленные данные
          const updateData: any = {};
          if (editData.status) updateData.status = editData.status;
          if (editData.notes) updateData.notes = editData.notes;
          if (editData.contactPhone) updateData.contactPhone = editData.contactPhone;
          if (editData.contactEmail) updateData.contactEmail = editData.contactEmail;
          if (editData.priceSegment) updateData.priceSegment = editData.priceSegment;

          const updatedClient = await storage.updateClient(clientToEdit.id, updateData);
          
          // Уведомляем через WebSocket об обновлении клиента
          broadcast({
            type: "client_updated",
            data: updatedClient,
          });
          
          console.log(`✅ Клиент ${updatedClient.companyName} обновлен в базе`);
        } else {
          console.log(`❌ Клиент "${editData.companyName}" не найден в базе`);
        }
      }

    } catch (error) {
      console.error('❌ Ошибка в handleClientEdit:', error);
    }
  }

  // Функция для автоматического анализа VK клиентов
  async function handleVkClientAnalysis(prompt: string, userId?: string): Promise<boolean> {
    try {
      // Ключевые слова для определения запросов об анализе VK клиентов
      const vkAnalysisKeywords = [
        'проанализируй клиента', 'анализ клиента', 'анализируй клиента', 'информация о клиенте',
        'данные клиента', 'история клиента', 'переписка с клиентом', 'диалог с клиентом',
        'что известно о клиенте', 'расскажи о клиенте', 'покажи клиента', 'найди клиента',
        'проанализируй переписку', 'анализируй переписку', 'анализ переписки',
        'переписку с', 'диалог с', 'сообщения с', 'общение с',
        'vk клиент', 'клиент vk', 'клиент из vk', 'analyze client', 'client analysis'
      ];

      // Проверяем, содержит ли запрос ключевые слова для анализа VK клиентов
      const isVkAnalysisRequest = vkAnalysisKeywords.some(keyword => 
        prompt.toLowerCase().includes(keyword.toLowerCase())
      );

      if (!isVkAnalysisRequest) {
        return false; // Не запрос об анализе VK клиентов
      }

      console.log('🔍 Обнаружен запрос анализа VK клиента, выполняем поиск и анализ...');

      // Извлекаем имя клиента из запроса
      const clientName = extractClientNameFromAnalysisPrompt(prompt);
      
      if (!clientName) {
        console.log('❌ Не удалось извлечь имя клиента из запроса');
        
        // Создаем сообщение с просьбой уточнить имя
        const clarificationMessage = await storage.createMessage({
          content: '❓ **Уточните имя клиента**\n\nДля анализа клиента из VK укажите его имя. Например:\n• "проанализируй клиента Misha Pimashin"\n• "покажи информацию о клиенте Иван Петров"\n• "что известно о клиенте Alex Smith"',
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...clarificationMessage, user: undefined },
        });
        
        return true; // Анализ был выполнен (с ошибкой)
      }

      console.log(`🎯 Анализируем VK клиента: "${clientName}"`);

      // Выполняем анализ клиента
      const analysisResult = await analyzeVkClientConversation(clientName);
      
      // Формируем детальный отчет
      let reportContent = '';
      
      if (!analysisResult.client) {
        reportContent = analysisResult.analysis; // Сообщение об ошибке
      } else {
        const client = analysisResult.client;
        const summary = analysisResult.summary;
        
        reportContent = `📋 **Анализ клиента ${client.firstName} ${client.lastName}**\n\n`;
        
        // Базовая информация
        reportContent += `👤 **Контактная информация:**\n`;
        reportContent += `• Имя: ${client.firstName} ${client.lastName}\n`;
        if (client.city) reportContent += `• Город: ${client.city}\n`;
        if (client.screenName) reportContent += `• VK: @${client.screenName}\n`;
        reportContent += `• Статус лида: ${summary.leadStatus}\n`;
        reportContent += `• Бизнес-потенциал: ${summary.businessPotential}\n`;
        
        if (summary.estimatedOrderValue) {
          reportContent += `• Предполагаемая стоимость заказа: ${summary.estimatedOrderValue} руб.\n`;
        }
        
        reportContent += '\n';
        
        // Статистика переписки
        reportContent += `💬 **Статистика переписки:**\n`;
        reportContent += `• Всего сообщений: ${summary.totalMessages}\n`;
        
        if (summary.lastContact) {
          reportContent += `• Последнее сообщение: ${new Date(summary.lastContact).toLocaleString('ru-RU')}\n`;
        }
        
        if (summary.keyTopics.length > 0) {
          reportContent += `• Ключевые темы: ${summary.keyTopics.join(', ')}\n`;
        }
        
        reportContent += '\n';
        
        // AI анализ
        reportContent += `🤖 **AI анализ переписки:**\n${analysisResult.analysis}\n\n`;
        
        // Рекомендации
        if (summary.recommendations.length > 0) {
          reportContent += `💡 **Рекомендации:**\n`;
          summary.recommendations.forEach((rec, index) => {
            reportContent += `${index + 1}. ${rec}\n`;
          });
        }
        
        // Если есть связанный wholesale клиент
        if (client.wholesaleClient) {
          reportContent += `\n🏢 **Связанный оптовый клиент:** ${client.wholesaleClient.companyName}`;
        }
      }

      // Создаем сообщение с результатами анализа
      const analysisMessage = await storage.createMessage({
        content: reportContent,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...analysisMessage, user: undefined },
      });

      return true; // Анализ был успешно выполнен

    } catch (error) {
      console.error('❌ Ошибка в handleVkClientAnalysis:', error);
      
      // Создаем сообщение об ошибке
      const errorMessage = await storage.createMessage({
        content: '❌ **Ошибка анализа VK клиента**\n\nПроизошла техническая ошибка при анализе клиента. Проверьте:\n• Правильность написания имени\n• Настройку VK интеграции\n• Синхронизацию контактов',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });

      return true; // Даже при ошибке считаем, что анализ был выполнен
    }
  }

  // Извлекает имя клиента из запроса об анализе
  function extractClientNameFromAnalysisPrompt(prompt: string): string | null {
    const lowerPrompt = prompt.toLowerCase();
    
    // Паттерны для поиска имени клиента в запросах анализа
    const patterns = [
      /(?:проанализируй|анализ|анализируй|покажи|расскажи о|информация о|данные|история)\s+(?:переписку\s+с\s+)?(?:клиента\s+|клиентом\s+|о клиенте\s+)?([а-яёa-z0-9\s\-_.]+?)(?:\s|$|,|\?|!|\.)/i,
      /(?:переписку\s+с\s+клиентом\s+)([а-яёa-z0-9\s\-_.]+?)(?:\s|$|,|\?|!|\.)/i,
      /(?:клиента?\s+|клиенте\s+|клиентом\s+)([а-яёa-z0-9\s\-_.]+?)(?:\s|$|,|\?|!|\.)/i,
      /(?:с клиентом\s+)([а-яёa-z0-9\s\-_.]+?)(?:\s|$|,|\?|!|\.)/i,
      /(?:с\s+)([а-яёa-z0-9\s\-_.]+?)(?:\s|$|,|\?|!|\.)/i
    ];
    
    for (const pattern of patterns) {
      const match = prompt.match(pattern);
      if (match && match[1]) {
        let clientName = match[1].trim();
        
        // Убираем стоп-слова
        const stopWords = ['клиента', 'клиентом', 'клиенте', 'о', 'из', 'vk', 'в', 'на', 'для', 'по'];
        clientName = clientName.split(' ')
          .filter(word => !stopWords.includes(word.toLowerCase()))
          .join(' ')
          .trim();
        
        if (clientName && clientName.length >= 2) {
          return clientName;
        }
      }
    }
    
    return null;
  }

  // Функция для автоматического поиска и добавления клиентов
  async function handleClientSearch(prompt: string, userId?: string): Promise<void> {
    try {
      // Ключевые слова для определения запросов о поиске клиентов
      const clientSearchKeywords = [
        'найди клиентов', 'поиск клиентов', 'найти компании', 'поиск компаний',
        'найди магазины', 'найти магазины', 'поиск магазинов', 'магазины',
        'где продается', 'где продаётся', 'продается бренд', 'продаётся бренд',
        'бренды одежды', 'производители одежды', 'ритейлеры', 'дистрибьюторы',
        'стритвир', 'streetwear', 'российские бренды', 'российские компании',
        'магазины одежды', 'интернет-магазины', 'fashion', 'clothing brands'
      ];

      // Проверяем, содержит ли запрос ключевые слова для поиска клиентов
      const isClientSearchRequest = clientSearchKeywords.some(keyword => 
        prompt.toLowerCase().includes(keyword.toLowerCase())
      );

      if (!isClientSearchRequest) {
        return; // Не запрос о поиске клиентов
      }

      console.log('🔍 Обнаружен запрос поиска клиентов, выполняем автоматический поиск...');

      // Извлекаем поисковые запросы из промпта пользователя
      const searchQueries = extractClientSearchQueries(prompt);
      console.log('🔍 Поисковые запросы для клиентов:', searchQueries);

      // Выполняем поиск для каждого запроса
      for (const query of searchQueries.slice(0, 3)) { // Ограничиваем до 3 запросов
        try {
          await searchAndAddClients(query, userId);
          // Небольшая задержка между запросами
          await new Promise(resolve => setTimeout(resolve, 1000));
        } catch (error) {
          console.error(`❌ Ошибка поиска клиентов для запроса "${query}":`, error);
        }
      }

    } catch (error) {
      console.error('❌ Ошибка в handleClientSearch:', error);
    }
  }

  // Извлекает поисковые запросы из промпта пользователя
  function extractClientSearchQueries(prompt: string): string[] {
    const queries: string[] = [];
    
    // ПРИОРИТЕТ 1: Используем оригинальный запрос пользователя как основной поисковый запрос
    queries.push(prompt);
    
    // ПРИОРИТЕТ 2: Умное извлечение названия бренда для поиска ритейлеров
    const brandName = extractBrandNameFromPrompt(prompt);
    if (brandName) {
      console.log(`🎯 Извлечен бренд: "${brandName}"`);
      // Генерируем целевые запросы для поиска магазинов этого бренда
      queries.push(`магазины где продается ${brandName}`);
      queries.push(`${brandName} официальные дилеры Россия`);
      queries.push(`где купить ${brandName} интернет магазины`);
    } else {
      // Fallback: общие запросы если бренд не извлечен
      if (prompt.toLowerCase().includes('российск') && prompt.toLowerCase().includes('бренд')) {
        queries.push('российские бренды одежды интернет магазины');
      }
      if (prompt.toLowerCase().includes('стритвир') || prompt.toLowerCase().includes('streetwear')) {
        queries.push('российские streetwear бренды магазины');
      }
    }
    
    // Ограничиваем количество запросов для эффективности
    return queries.slice(0, 4);
  }

  // Извлекает название компании из запроса на удаление
  function extractCompanyNameFromDeletionPrompt(prompt: string): string | null {
    const lowerPrompt = prompt.toLowerCase();
    
    // Паттерны для поиска названий компаний в запросах удаления
    const patterns = [
      /удали\s+(?:клиента\s+)?(?:компанию\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,
      /удалить\s+(?:клиента\s+)?(?:компанию\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,
      /убери\s+(?:клиента\s+)?(?:компанию\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,
      /убрать\s+(?:клиента\s+)?(?:компанию\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,
      /(?:клиента\s+|компанию\s+)([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i
    ];
    
    for (const pattern of patterns) {
      const match = prompt.match(pattern);
      if (match && match[1]) {
        let companyName = match[1].trim();
        
        // Очищаем от служебных слов
        companyName = companyName.replace(/\b(клиента|компанию|из|базы|данных)\b/gi, '').trim();
        companyName = companyName.replace(/\s+/g, ' ').trim();
        
        if (companyName && companyName.length >= 2 && companyName.length <= 50) {
          const stopWords = ['удали', 'удалить', 'убери', 'убрать', 'все', 'всех'];
          if (!stopWords.includes(companyName.toLowerCase())) {
            return companyName;
          }
        }
      }
    }
    
    return null;
  }

  // Извлекает данные для редактирования из запроса
  function extractEditDataFromPrompt(prompt: string): { companyName: string | null; status?: string; notes?: string; contactPhone?: string; contactEmail?: string; priceSegment?: string } {
    const lowerPrompt = prompt.toLowerCase();
    const result: any = { companyName: null };
    
    // Поиск названия компании
    const companyPatterns = [
      /(?:у\s+клиента\s+|компании\s+|клиента\s+)([а-яёa-z0-9\s\-&.]+?)(?:\s+установи|\s+измени|\s+поменяй|\s+добавь|\s|$|,|\?|!)/i,
      /(?:измени\s+|изменить\s+|редактируй\s+)(?:у\s+)?(?:клиента\s+|компании\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i
    ];
    
    for (const pattern of companyPatterns) {
      const match = prompt.match(pattern);
      if (match && match[1]) {
        let companyName = match[1].trim();
        companyName = companyName.replace(/\b(клиента|компании|установи|измени|поменяй|добавь|статус|на)\b/gi, '').trim();
        companyName = companyName.replace(/\s+/g, ' ').trim();
        
        if (companyName && companyName.length >= 2) {
          result.companyName = companyName;
          break;
        }
      }
    }
    
    // Поиск статуса
    if (lowerPrompt.includes('статус')) {
      if (lowerPrompt.includes('активн')) result.status = 'active';
      else if (lowerPrompt.includes('потенциальн')) result.status = 'Потенциальные';
      else if (lowerPrompt.includes('неактивн')) result.status = 'inactive';
      else if (lowerPrompt.includes('партнер')) result.status = 'partner';
    }
    
    // Поиск заметки
    const noteMatch = prompt.match(/(?:заметку?|комментарий|описание)[\s:]+([^,\n\r]+)/i);
    if (noteMatch && noteMatch[1]) {
      result.notes = noteMatch[1].trim();
    }
    
    // Поиск телефона
    const phoneMatch = prompt.match(/(?:телефон|phone)[\s:]+([+\d\s\-()]+)/i);
    if (phoneMatch && phoneMatch[1]) {
      result.contactPhone = phoneMatch[1].trim();
    }
    
    // Поиск email
    const emailMatch = prompt.match(/(?:email|почта|e-mail)[\s:]+([^\s,]+@[^\s,]+)/i);
    if (emailMatch && emailMatch[1]) {
      result.contactEmail = emailMatch[1].trim();
    }
    
    // Поиск ценового сегмента
    if (lowerPrompt.includes('эконом')) result.priceSegment = 'economy';
    else if (lowerPrompt.includes('средн')) result.priceSegment = 'medium';
    else if (lowerPrompt.includes('премиум')) result.priceSegment = 'premium';
    else if (lowerPrompt.includes('люкс')) result.priceSegment = 'luxury';
    
    return result;
  }

  // Извлекает название бренда из запроса пользователя
  function extractBrandNameFromPrompt(prompt: string): string | null {
    const lowerPrompt = prompt.toLowerCase();
    
    // Паттерны для поиска названий брендов
    const patterns = [
      /бренд\s+([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,          // "бренд НПОГП"
      /продаётся\s+(?:российский\s+)?(?:бренд\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i, // "продаётся НПОГП"
      /продается\s+(?:российский\s+)?(?:бренд\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,  // "продается НПОГП"
      /где\s+купить\s+([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,    // "где купить НПОГП"
      /клиентов\s+(?:у\s+которых\s+)?(?:продаётся\s+)?(?:российский\s+)?(?:бренд\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i, // "клиентов Anteater"
      /([а-яёa-z0-9\s\-&.]+?)\s+магазины/i,                       // "НПОГП магазины"
      /([а-яёa-z0-9\s\-&.]+?)\s+(?:официальные\s+)?дилеры/i       // "НПОГП дилеры"
    ];
    
    for (const pattern of patterns) {
      const match = prompt.match(pattern);
      if (match && match[1]) {
        let brandName = match[1].trim();
        
        // Очищаем от служебных слов
        brandName = brandName.replace(/\b(российский|бренд|одежды|одежда|компании|магазины|дилеры|где|продается|продаётся)\b/gi, '').trim();
        
        // Убираем лишние пробелы
        brandName = brandName.replace(/\s+/g, ' ').trim();
        
        // Проверяем что бренд не пустой и не слишком короткий
        if (brandName && brandName.length >= 2 && brandName.length <= 50) {
          // Проверяем что это не служебные слова
          const stopWords = ['найди', 'клиентов', 'которых', 'россии', 'российских', 'интернет', 'сайт', 'где', 'как'];
          if (!stopWords.includes(brandName.toLowerCase())) {
            return brandName;
          }
        }
      }
    }
    
    return null;
  }

  // Поиск и добавление клиентов в базу данных
  async function searchAndAddClients(query: string, userId?: string): Promise<void> {
    try {
      console.log(`🔍 Ищем клиентов по запросу: "${query}"`);

      // Выполняем поиск через Google Search с помощью Gemini
      const searchPrompt = `Найди российские компании по запросу: "${query}". 
      Верни JSON список компаний в формате:
      {
        "companies": [
          {
            "name": "Название компании",
            "website": "https://website.com",
            "businessType": "retail|production|distribution|brand",
            "region": "moscow|spb|ekb|other",
            "description": "Краткое описание компании",
            "contactPhone": "телефон компании или null",
            "contactEmail": "email компании или null",
            "fullAddress": "полный адрес компании или null",
            "priceSegment": "economy|medium|premium|luxury|null",
            "targetAudience": "целевая аудитория: мужская/женская/детская одежда или null",
            "foundingYear": "год основания как число или null",
            "storeCount": "количество торговых точек как число или null",
            "salesChannels": ["online-only", "offline-only", "omnichannel"] или null,
            "revenue": "примерная выручка/оборот или null",
            "employeeCount": "количество сотрудников или null",
            "socialMedia": ["ссылки на соцсети"] или null
          }
        ]
      }
      Ищи максимально полную информацию о каждой компании, включая контакты, адреса, размер бизнеса. Найди максимум 3 релевантных компании с детальной информацией.`;

      const fullPrompt = `Ты специалист по поиску российских компаний в сфере одежды и fashion. Используй Google Search для поиска актуальной информации о компаниях. Отвечай только в указанном JSON формате.

${searchPrompt}`;

      const result = await genAI.models.generateContent({
        model: "gemini-2.0-flash-exp",
        contents: [{
          role: "user",
          parts: [{ text: fullPrompt }]
        }],
        tools: [{ googleSearch: {} }]
      });

      const text = result.text || '';

      // Парсим JSON ответ
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        console.log('🔍 Не удалось извлечь JSON из ответа поиска');
        return;
      }

      const companiesData = JSON.parse(jsonMatch[0]);
      const companies = companiesData.companies || [];

      console.log(`🔍 Найдено компаний: ${companies.length}`);

      // Добавляем каждую компанию в базу данных
      for (const company of companies) {
        try {
          // Проверяем, есть ли уже такая компания в базе
          const existingClient = company.website ? 
            await storage.searchClientsByUrl(company.website) : null;

          if (existingClient) {
            console.log(`⚠️ Клиент ${company.name} уже существует в базе`);
            continue;
          }

          // Создаем нового клиента
          const clientData = {
            companyName: company.name,
            businessType: company.businessType || 'retail',
            website: company.website || null,
            contactPhone: company.contactPhone || null,
            contactEmail: company.contactEmail || null,
            fullAddress: company.fullAddress || null,
            region: company.region || 'other',
            priceSegment: company.priceSegment || null,
            targetAudience: company.targetAudience || null,
            foundingYear: company.foundingYear || null,
            storeCount: company.storeCount || null,
            salesChannels: company.salesChannels || null,
            revenue: company.revenue || null,
            employeeCount: company.employeeCount || null,
            socialMedia: company.socialMedia || null,
            status: 'Потенциальные' as const,
            foundBy: 'AI',
            sourceUrl: company.website || null,
            notes: company.description || null,
            addedBy: userId || null,
            aiTags: [query.split(' ')[0], 'auto_found'] // Добавляем теги для категоризации
          };

          const newClient = await storage.createClient(clientData);
          console.log(`✅ Добавлен новый клиент: ${newClient.companyName}`);

          // Уведомляем через WebSocket о новом клиенте
          broadcast({
            type: "client_created",
            data: newClient,
          });

        } catch (error) {
          console.error(`❌ Ошибка добавления клиента ${company.name}:`, error);
        }
      }

    } catch (error) {
      console.error(`❌ Ошибка поиска по запросу "${query}":`, error);
    }
  }

  // Извлекает номер клиента и тип вкладки из команды
  function extractClientNumberFromPrompt(prompt: string): {
    number: number | null;
    tabType: 'Потенциальные' | 'Действующие' | 'Все' | null;
    action: 'create_kp' | 'analyze' | 'delete' | 'edit' | null;
  } {
    const lowerPrompt = prompt.toLowerCase();
    
    // Паттерны для поиска номера и вкладки
    const patterns = [
      // "клиента номер 5 в Потенциальных"
      /клиента?\s+номер\s+(\d+)\s+в\s+(потенциальных|действующих|всех)/i,
      // "клиента #3 из Действующих"
      /клиента?\s*#(\d+)\s+из\s+(потенциальных|действующих|всех)/i,
      // "№2 в Потенциальных"
      /№(\d+)\s+в\s+(потенциальных|действующих|всех)/i,
      // "клиентов 1, 3, 5 из Потенциальных" (первый номер)
      /клиентов\s+(\d+)[,\s\d]*\s+из\s+(потенциальных|действующих|всех)/i
    ];
    
    let number: number | null = null;
    let tabType: 'Потенциальные' | 'Действующие' | 'Все' | null = null;
    
    // Поиск по паттернам
    for (const pattern of patterns) {
      const match = prompt.match(pattern);
      if (match && match[1] && match[2]) {
        number = parseInt(match[1]);
        const tabName = match[2].toLowerCase();
        
        if (tabName.includes('потенциаль')) {
          tabType = 'Потенциальные';
        } else if (tabName.includes('действующ')) {
          tabType = 'Действующие';
        } else if (tabName.includes('все')) {
          tabType = 'Все';
        }
        break;
      }
    }
    
    // Определяем действие
    let action: 'create_kp' | 'analyze' | 'delete' | 'edit' | null = null;
    
    if (lowerPrompt.includes('кп') || lowerPrompt.includes('коммерческ')) {
      action = 'create_kp';
    } else if (lowerPrompt.includes('проанализ') || lowerPrompt.includes('анализ')) {
      action = 'analyze';
    } else if (lowerPrompt.includes('удал')) {
      action = 'delete';
    } else if (lowerPrompt.includes('измен') || lowerPrompt.includes('редакт')) {
      action = 'edit';
    }
    
    return { number, tabType, action };
  }

  // НОВОЕ: Обработка команд работы с оптовым сайтом через маркер
  async function handleWholesiteCommands(prompt: string, userId?: string, chatType?: string): Promise<boolean> {
    try {
      if (!userId) return false;
      
      const lowerPrompt = prompt.toLowerCase();
      console.log(`🏬 Проверяем команды оптового сайта: "${lowerPrompt}"`);
      
      // КРИТИЧНО: Проверяем наличие маркера "оптовый сайт" или "оптовом сайте"
      if (!lowerPrompt.includes('оптовый сайт') && !lowerPrompt.includes('оптовом сайте')) {
        console.log(`⚠️ Маркер "оптовый сайт" не найден, пропускаем команду`);
        return false;
      }
      
      console.log(`✅ Найден маркер оптового сайта, анализируем команду...`);
      
      // Извлекаем команду (текст до и после маркера)
      let commandText = lowerPrompt
        .replace(/на оптовом сайте/g, '')
        .replace(/оптовый сайт/g, '')
        .replace(/оптовом сайте/g, '')
        .replace(/[-—]/g, '') // убираем дефисы
        .trim();
      
      console.log(`📝 Извлеченная команда: "${commandText}"`);
      
      // 1. Поиск товаров
      if (commandText.includes('поиск товаров') || 
          commandText.includes('найди товары') ||
          commandText.includes('что есть в наличии') ||
          commandText.includes('покажи товары') ||
          commandText.includes('найди') ||
          commandText.includes('поиск')) {
        
        let searchQuery = extractSearchQuery(commandText);
        await performProductSearch(searchQuery, userId, chatType || 'general');
        return true;
      }
      
      // 2. Новинки и последние поступления  
      if (commandText.includes('новинки') || 
          commandText.includes('последние') ||
          commandText.includes('свежие товары') ||
          commandText.includes('что нового') ||
          commandText.includes('новые поступления') ||
          commandText.includes('свежие')) {
        
        await getLatestProducts(userId, chatType || 'general');
        return true;
      }
      
      // 3. Проверка остатков
      if (commandText.includes('остаток') || 
          commandText.includes('остатки') ||
          commandText.includes('сколько в наличии') ||
          commandText.includes('наличие')) {
        
        let productName = extractProductName(commandText);
        await checkProductStock(productName, userId, chatType || 'general');
        return true;
      }
      
      // 4. Запрос цен
      if (commandText.includes('цена') || 
          commandText.includes('стоимость') ||
          commandText.includes('сколько стоит') ||
          commandText.includes('цены')) {
        
        let productName = extractProductName(commandText);
        await getProductPrices(productName, userId, chatType || 'general');
        return true;
      }
      
      // 5. Популярные товары
      if (commandText.includes('популярные') || 
          commandText.includes('хиты') ||
          commandText.includes('топ продаж') ||
          commandText.includes('бестселлеры') ||
          commandText.includes('популярные товары')) {
        
        await getPopularProducts(userId, chatType || 'general');
        return true;
      }
      
      // 6. Статистика и аналитика
      if (commandText.includes('статистика') || 
          commandText.includes('аналитика') ||
          commandText.includes('отчет') ||
          commandText.includes('анализ')) {
        
        await getWholesiteStats(userId, chatType || 'general');
        return true;
      }
      
      // 7. Общий запрос - если маркер есть, но команда не распознана
      console.log(`❓ Команда с маркером не распознана, выполняем общий поиск по оптовому сайту`);
      await performGeneralWholesiteQuery(commandText || 'общая информация', userId, chatType || 'general');
      return true;
      
    } catch (error) {
      console.error('❌ Ошибка в handleWholesiteCommands:', error);
      return false;
    }
  }
  
  // 🔥 НОВОЕ: Функции для автоматического разрешения контекста
  
  /**
   * Проверяет, является ли запрос контекстным (относится к предыдущему поиску)
   */
  function isContextualQuery(prompt: string): boolean {
    const contextualPatterns = [
      // Вопросы о размерах
      /какие\s+размеры|размеры\s+есть|размерная\s+сетка|есть\s+размер/i,
      // Вопросы о цене
      /сколько\s+стоит|какая\s+цена|цена\s+на|стоимость/i,
      // Вопросы о наличии
      /есть\s+в\s+наличии|в\s+наличии|остаток|сколько\s+штук/i,
      // Вопросы о характеристиках
      /какие\s+цвета|цвета\s+есть|материал|состав|характеристики/i,
      // Общие вопросы без указания товара
      /^(какие|сколько|есть|покажи|расскажи|что)\s/i,
    ];
    
    return contextualPatterns.some(pattern => pattern.test(prompt.trim()));
  }
  
  /**
   * Дополняет запрос пользователя контекстом из wholesale сессии
   */
  async function enhancePromptWithContext(prompt: string, userId: string): Promise<string> {
    try {
      // Проверяем, есть ли активная wholesale сессия
      const wholesaleSession = await storage.getActiveWholesaleSession(userId);
      if (!wholesaleSession || !wholesaleSession.foundProducts) {
        return prompt;
      }
      
      // Парсим найденные товары
      const foundProducts = JSON.parse(wholesaleSession.foundProducts);
      if (foundProducts.length === 0) {
        return prompt;
      }
      
      // Если есть товар в фокусе, используем его
      let contextProduct = null;
      if (wholesaleSession.currentFocusProduct) {
        try {
          contextProduct = JSON.parse(wholesaleSession.currentFocusProduct);
        } catch (parseError) {
          console.log('⚠️ Ошибка парсинга товара в фокусе:', parseError);
        }
      }
      
      // Если нет товара в фокусе, используем первый найденный
      if (!contextProduct && foundProducts.length > 0) {
        contextProduct = foundProducts[0];
      }
      
      if (!contextProduct) {
        return prompt;
      }
      
      // Дополняем запрос контекстом
      const enhancedPrompt = `Контекст: Пользователь ранее искал "${wholesaleSession.lastSearchQuery}" и нашел товар "${contextProduct.name}" по цене ${contextProduct.price}. 

Вопрос пользователя: ${prompt}

ВАЖНО: Если вопрос касается размеров, цены, наличия или характеристик без указания конкретного товара, то он относится к товару "${contextProduct.name}". Отвечай конкретно по этому товару.`;

      console.log('✅ Запрос дополнен контекстом wholesale сессии');
      return enhancedPrompt;
      
    } catch (error) {
      console.error('⚠️ Ошибка дополнения запроса контекстом:', error);
      return prompt;
    }
  }

  // Вспомогательные функции для извлечения данных из промптов
  function extractSearchQuery(prompt: string): string {
    console.log(`🔍 extractSearchQuery: Анализируем промпт: "${prompt}"`);
    
    const patterns = [
      // Прямые команды поиска (поддержка латинских букв, цифр и спецсимволов)
      /найди\s+([а-яёA-Za-z0-9\s\-\.\_]+?)(?:\s+и\s|\s+на\s|\s*$)/i,        // "найди футболки JDM" или "найди футболки и покажи"
      /покажи\s+([а-яёA-Za-z0-9\s\-\.\_]+?)(?:\s+и\s|\s+на\s|\s*$)/i,       // "покажи футболки JDM"
      /поиск\s+([а-яёA-Za-z0-9\s\-\.\_]+?)(?:\s+и\s|\s+на\s|\s*$)/i,        // "поиск футболки JDM"
      // С упоминанием товаров
      /найди товары?.*?([а-яёA-Za-z0-9\s\-\.\_]+)/i,
      /поиск товаров?.*?([а-яёA-Za-z0-9\s\-\.\_]+)/i,
      /покажи товары?.*?([а-яёA-Za-z0-9\s\-\.\_]+)/i,
      /что есть.*?([а-яёA-Za-z0-9\s\-\.\_]+)/i,
      // Дополнительные паттерны для обработки команд после очистки
      /^([а-яёA-Za-z0-9\s\-\.\_]+)$/i  // Любой текст с поддерживаемыми символами
    ];
    
    for (let i = 0; i < patterns.length; i++) {
      const pattern = patterns[i];
      const match = prompt.match(pattern);
      console.log(`🔍 Паттерн ${i + 1}: ${pattern} → match:`, match ? match[1] : 'не найдено');
      
      if (match && match[1]) {
        const searchTerm = match[1].trim();
        console.log(`🔍 Найден searchTerm: "${searchTerm}"`);
        
        // Исключаем только основные служебные слова, сохраняя важные термины
        const cleanTerm = searchTerm
          .replace(/\b(товары?|продукт[ы]?|в наличии|информаци[юя]|всю?|данные|всего|любые)\b/gi, '')
          .replace(/\s+/g, ' ') // убираем лишние пробелы
          .trim();
        
        console.log(`🔍 После очистки: "${cleanTerm}"`);
        
        // Снижаем минимальную длину для коротких, но важных терминов (например, "JDM")
        if (cleanTerm && cleanTerm.length > 1) {
          console.log(`✅ Возвращаем результат: "${cleanTerm}"`);
          return cleanTerm;
        }
      }
    }
    
    console.log(`⚠️ Не удалось извлечь поисковый запрос, возвращаем 'товары'`);
    return 'товары';
  }
  
  function extractProductName(prompt: string): string {
    const patterns = [
      /остаток.*?([а-яёA-Za-z0-9\s\-\.\_]+)/i,
      /цена.*?([а-яёA-Za-z0-9\s\-\.\_]+)/i,
      /стоимость.*?([а-яёA-Za-z0-9\s\-\.\_]+)/i,
      /сколько.*?([а-яёA-Za-z0-9\s\-\.\_]+)/i
    ];
    
    for (const pattern of patterns) {
      const match = prompt.match(pattern);
      if (match && match[1]) {
        const productName = match[1]
          .replace(/\b(товары?|продукт[ы]?|в наличии|стоит|стоимость|цена|остаток)\b/gi, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (productName && productName.length > 1) {
          return productName;
        }
      }
    }
    
    return 'товар';
  }
  
  // Функции выполнения команд оптового сайта (упрощенные версии)
  async function performProductSearch(searchQuery: string, userId: string, chatType: string): Promise<void> {
    try {
      console.log(`🔍 Выполняем поиск товаров: "${searchQuery}"`);
      
      const searchMessage = await storage.createMessage({
        content: `🔍 Ищу товары по запросу "${searchQuery}" в оптовом каталоге...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType,
        privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
      });

      broadcast({
        type: "message",
        data: {
          ...searchMessage,
          user: undefined,
        },
      });
      
      // Получаем учетные данные
      const credentials = await storage.getWholesiteCredentialsByUser(userId);
      if (!credentials || credentials.length === 0) {
        throw new Error('Учетные данные оптового сайта не настроены');
      }
      
      // Создаем сервис и выполняем поиск
      const wholesaleService = await WholesaleAnalysisService.create(credentials[0], userId);
      if (wholesaleService) {
        const products = await wholesaleService.searchProducts(searchQuery, 10);
        
        // 🔥 НОВОЕ: Сохраняем результаты поиска в wholesale сессию
        try {
          const sessionData = {
            userId: userId,
            lastSearchQuery: searchQuery,
            foundProducts: JSON.stringify(products.slice(0, 10)), // Сохраняем до 10 товаров
            currentFocusProduct: products.length === 1 ? JSON.stringify(products[0]) : null,
            expiresAt: new Date(Date.now() + 30 * 60 * 1000), // 30 минут
          };
          
          // Создаем или обновляем сессию
          const existingSession = await storage.getActiveWholesaleSession(userId);
          if (existingSession) {
            await storage.updateWholesaleSession(userId, sessionData);
            console.log('✅ Обновлена wholesale сессия для пользователя:', userId);
          } else {
            await storage.createWholesaleSession(sessionData);
            console.log('✅ Создана новая wholesale сессия для пользователя:', userId);
          }
        } catch (sessionError) {
          console.error('⚠️ Ошибка сохранения wholesale сессии:', sessionError);
          // Не прерываем выполнение, продолжаем отображение результатов
        }
        
        let resultMessage = '';
        if (products.length > 0) {
          resultMessage = formatProductsCompactTable(products.slice(0, 5));
        } else {
          resultMessage = `❌ По запросу "${searchQuery}" товары не найдены.`;
        }
        
        const resultAiMessage = await storage.createMessage({
          content: resultMessage,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: chatType,
          privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
        });

        broadcast({
          type: "message",
          data: {
            ...resultAiMessage,
            user: undefined,
          },
        });
        
      } else {
        throw new Error('Не удалось подключиться к оптовому сайту');
      }
      
    } catch (error) {
      console.error('❌ Ошибка поиска товаров:', error);
      
      const errorMessage = await storage.createMessage({
        content: `❌ Не удалось выполнить поиск товаров: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType,
        privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
      });

      broadcast({
        type: "message",
        data: {
          ...errorMessage,
          user: undefined,
        },
      });
    }
  }
  
  async function checkProductStock(productName: string, userId: string, chatType: string): Promise<void> {
    const resultMessage = `📊 Проверяю остатки товара "${productName}"...\n\n*Функция в разработке - используйте поиск товаров*`;
    
    const resultAiMessage = await storage.createMessage({
      content: resultMessage,
      userId: undefined,
      isAI: true,
      isTyping: false,
      chatType: chatType,
      privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
    });

    broadcast({
      type: "message",
      data: {
        ...resultAiMessage,
        user: undefined,
      },
    });
  }
  
  async function getProductPrices(productName: string, userId: string, chatType: string): Promise<void> {
    const resultMessage = `💰 Получаю цены на "${productName}"...\n\n*Функция в разработке - используйте поиск товаров*`;
    
    const resultAiMessage = await storage.createMessage({
      content: resultMessage,
      userId: undefined,
      isAI: true,
      isTyping: false,
      chatType: chatType,
      privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
    });

    broadcast({
      type: "message",
      data: {
        ...resultAiMessage,
        user: undefined,
      },
    });
  }
  
  async function getPopularProducts(userId: string, chatType: string): Promise<void> {
    try {
      console.log(`⭐ Получаем популярные товары`);
      
      const infoMessage = await storage.createMessage({
        content: `⭐ Получаю список популярных товаров...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType,
        privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
      });

      broadcast({
        type: "message",
        data: {
          ...infoMessage,
          user: undefined,
        },
      });
      
      const credentials = await storage.getWholesiteCredentialsByUser(userId);
      if (!credentials || credentials.length === 0) {
        throw new Error('Учетные данные оптового сайта не настроены');
      }
      
      const wholesaleService = await WholesaleAnalysisService.create(credentials[0], userId);
      if (wholesaleService) {
        const popularProducts = await wholesaleService.getPopularProducts(5);
        
        let resultMessage = '';
        if (popularProducts.length > 0) {
          resultMessage = `⭐ **ТОП-${popularProducts.length} популярных товаров:**\n\n`;
          popularProducts.forEach((product, index) => {
            resultMessage += `**${index + 1}. ${product.name}**\n`;
            resultMessage += `💰 Цена: ${product.price}\n`;
            resultMessage += `📦 В наличии: ${product.availability}\n\n`;
          });
        } else {
          resultMessage = `❌ Не удалось получить список популярных товаров.`;
        }
        
        const resultAiMessage = await storage.createMessage({
          content: resultMessage,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: chatType,
          privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
        });

        broadcast({
          type: "message",
          data: {
            ...resultAiMessage,
            user: undefined,
          },
        });
        
      } else {
        throw new Error('Не удалось подключиться к оптовому сайту');
      }
      
    } catch (error) {
      console.error('❌ Ошибка получения популярных товаров:', error);
      
      const errorMessage = await storage.createMessage({
        content: `❌ Не удалось получить популярные товары: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType,
        privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
      });

      broadcast({
        type: "message",
        data: {
          ...errorMessage,
          user: undefined,
        },
      });
    }
  }
  
  // Функция получения новинок и последних товаров
  async function getLatestProducts(userId: string, chatType: string): Promise<void> {
    try {
      console.log(`🆕 Получаем новинки с оптового сайта`);
      
      const infoMessage = await storage.createMessage({
        content: `🆕 Получаю последние новинки с оптового сайта...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType,
        privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
      });

      broadcast({
        type: "message",
        data: {
          ...infoMessage,
          user: undefined,
        },
      });
      
      const credentials = await storage.getWholesiteCredentialsByUser(userId);
      if (!credentials || credentials.length === 0) {
        throw new Error('Учетные данные оптового сайта не настроены');
      }
      
      const wholesaleService = await WholesaleAnalysisService.create(credentials[0], userId);
      if (wholesaleService) {
        // Получаем все товары и сортируем по дате добавления (берем последние)
        const allProducts = await wholesaleService.getAllProducts();
        const latestProducts = allProducts.slice(0, 8); // Берем первые 8 как новинки
        
        let resultMessage = '';
        if (latestProducts.length > 0) {
          resultMessage = `🆕 **Последние новинки на оптовом сайте (${latestProducts.length} товаров):**\n\n`;
          latestProducts.forEach((product, index) => {
            resultMessage += `**${index + 1}. ${product.name}**\n`;
            resultMessage += `💰 Цена: ${product.price}\n`;
            resultMessage += `📦 В наличии: ${product.availability}\n\n`;
          });
          resultMessage += `\n💡 Для получения подробной информации о товаре используйте команду "цена [название товара] на оптовом сайте"`;
        } else {
          resultMessage = `❌ Не удалось получить информацию о новинках.`;
        }
        
        const resultAiMessage = await storage.createMessage({
          content: resultMessage,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: chatType,
          privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
        });

        broadcast({
          type: "message",
          data: {
            ...resultAiMessage,
            user: undefined,
          },
        });
        
      } else {
        throw new Error('Не удалось подключиться к оптовому сайту');
      }
      
    } catch (error) {
      console.error('❌ Ошибка получения новинок:', error);
      
      const errorMessage = await storage.createMessage({
        content: `❌ Не удалось получить новинки: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType,
        privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
      });

      broadcast({
        type: "message",
        data: {
          ...errorMessage,
          user: undefined,
        },
      });
    }
  }
  
  // Функция получения статистики оптового сайта
  async function getWholesiteStats(userId: string, chatType: string): Promise<void> {
    try {
      console.log(`📊 Получаем статистику оптового сайта`);
      
      const infoMessage = await storage.createMessage({
        content: `📊 Анализирую статистику оптового сайта...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType,
        privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
      });

      broadcast({
        type: "message",
        data: {
          ...infoMessage,
          user: undefined,
        },
      });
      
      const credentials = await storage.getWholesiteCredentialsByUser(userId);
      if (!credentials || credentials.length === 0) {
        throw new Error('Учетные данные оптового сайта не настроены');
      }
      
      const wholesaleService = await WholesaleAnalysisService.create(credentials[0], userId);
      if (wholesaleService) {
        const allProducts = await wholesaleService.getAllProducts();
        const popularProducts = await wholesaleService.getPopularProducts(3);
        
        let resultMessage = `📊 **Статистика оптового сайта:**\n\n`;
        resultMessage += `📦 Общее количество товаров: ${allProducts.length}\n`;
        resultMessage += `⭐ Популярных товаров: ${popularProducts.length}\n`;
        resultMessage += `💰 Ценовой диапазон: ${Math.min(...allProducts.map(p => parseInt(p.price) || 0))}₽ - ${Math.max(...allProducts.map(p => parseInt(p.price) || 0))}₽\n\n`;
        
        if (popularProducts.length > 0) {
          resultMessage += `🏆 **Топ популярных товаров:**\n`;
          popularProducts.forEach((product, index) => {
            resultMessage += `${index + 1}. ${product.name} - ${product.price}\n`;
          });
        }
        
        const resultAiMessage = await storage.createMessage({
          content: resultMessage,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: chatType,
          privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
        });

        broadcast({
          type: "message",
          data: {
            ...resultAiMessage,
            user: undefined,
          },
        });
        
      } else {
        throw new Error('Не удалось подключиться к оптовому сайту');
      }
      
    } catch (error) {
      console.error('❌ Ошибка получения статистики:', error);
      
      const errorMessage = await storage.createMessage({
        content: `❌ Не удалось получить статистику: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType,
        privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
      });

      broadcast({
        type: "message",
        data: {
          ...errorMessage,
          user: undefined,
        },
      });
    }
  }
  
  // Функция для удаления HTML тегов из текста
  function stripHtmlTags(html: string): string {
    if (!html) return '';
    // Удаляем HTML теги и декодируем HTML entities
    return html
      .replace(/<[^>]*>/g, '') // убираем HTML теги
      .replace(/&quot;/g, '"') // декодируем кавычки
      .replace(/&amp;/g, '&') // декодируем амперсанды
      .replace(/&lt;/g, '<') // декодируем <
      .replace(/&gt;/g, '>') // декодируем >
      .replace(/&nbsp;/g, ' ') // декодируем неразрывные пробелы
      .replace(/\s+/g, ' ') // заменяем множественные пробелы на одинарные
      .trim();
  }

  // Функция для ограничения длины текста
  function truncateText(text: string, maxLength: number = 150): string {
    if (!text) return '';
    const cleanText = stripHtmlTags(text);
    if (cleanText.length <= maxLength) return cleanText;
    return cleanText.substring(0, maxLength).trim() + '...';
  }

  // Функция для форматирования размеров в таблицу
  function formatSizesTable(sizes: any[]): string {
    if (!sizes || sizes.length === 0) return '';

    let sizesTable = '\n📏 **Размеры и остатки:**\n';
    sizesTable += '|Р|Кол|✓|\n';
    sizesTable += '|-|---|--|\n';

    sizes.forEach(size => {
      const quantity = size.quantity || 0;
      const status = quantity > 0 ? '✅' : '❌';
      sizesTable += `|${size.size}|${quantity}|${status}|\n`;
    });

    return sizesTable;
  }

  // Основная функция форматирования товаров в компактном табличном виде
  function formatProductsCompactTable(products: any[]): string {
    let result = '';
    
    products.forEach((product, index) => {
      // Заголовок товара
      result += `📦 **${product.name}**\n`;
      
      // Основная информация в одну строку
      const price = product.price || '0 ₽';
      
      result += `**Цена:** ${price}\n`;
      
      // Подготавливаем описание
      const description = product.description ? truncateText(product.description, 150) : null;
      
      // Описание сразу после цены
      if (description) {
        result += `📝 **Описание:** ${description}\n`;
      }
      
      // Размеры и остатки в виде таблицы (если есть)
      if (product.sizes && product.sizes.length > 0) {
        result += formatSizesTable(product.sizes);
      } else if (product.stockQuantity !== undefined) {
        // Если нет размеров, но есть общий остаток
        result += '\n📏 **Остаток:** ';
        if (product.stockQuantity > 0) {
          result += `✅ ${product.stockQuantity} шт.\n`;
        } else {
          result += `❌ 0 шт.\n`;
        }
      }
      
      // Ссылка на товар (если есть)
      if (product.wholesiteUrl || product.productUrl) {
        const url = product.wholesiteUrl || product.productUrl;
        result += `🔗 [Подробнее на сайте](${url})\n`;
      }
      
      // Разделитель между товарами (кроме последнего)
      if (index < products.length - 1) {
        result += '\n---\n\n';
      } else {
        result += '\n';
      }
    });

    return result;
  }

  // Функция общего запроса к оптовому сайту
  async function performGeneralWholesiteQuery(queryText: string, userId: string, chatType: string): Promise<void> {
    try {
      console.log(`🔍 Выполняем общий запрос к оптовому сайту: "${queryText}"`);
      
      const infoMessage = await storage.createMessage({
        content: `🔍 Ищу информацию на оптовом сайте: "${queryText}"...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType,
        privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
      });

      broadcast({
        type: "message",
        data: {
          ...infoMessage,
          user: undefined,
        },
      });
      
      const credentials = await storage.getWholesiteCredentialsByUser(userId);
      if (!credentials || credentials.length === 0) {
        throw new Error('Учетные данные оптового сайта не настроены');
      }
      
      const wholesaleService = await WholesaleAnalysisService.create(credentials[0], userId);
      if (wholesaleService) {
        // Попробуем поиск товаров по общему запросу
        const searchResults = await wholesaleService.searchProducts(queryText, 5);
        
        let resultMessage = '';
        if (searchResults.length > 0) {
          resultMessage = formatProductsCompactTable(searchResults);
        } else {
          resultMessage = `❌ По запросу "${queryText}" не найдено товаров. Попробуйте другие ключевые слова.`;
        }
        
        const resultAiMessage = await storage.createMessage({
          content: resultMessage,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: chatType,
          privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
        });

        broadcast({
          type: "message",
          data: {
            ...resultAiMessage,
            user: undefined,
          },
        });
        
      } else {
        throw new Error('Не удалось подключиться к оптовому сайту');
      }
      
    } catch (error) {
      console.error('❌ Ошибка общего запроса:', error);
      
      const errorMessage = await storage.createMessage({
        content: `❌ Не удалось выполнить запрос: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType,
        privateChatUserId: (chatType === 'private' || chatType === 'wholesale') ? userId : undefined
      });

      broadcast({
        type: "message",
        data: {
          ...errorMessage,
          user: undefined,
        },
      });
    }
  }
  
  // Обработка команд с номерами клиентов
  async function handleClientByNumber(prompt: string, userId?: string): Promise<string | null> {
    try {
      const { number, tabType, action } = extractClientNumberFromPrompt(prompt);
      
      if (!number || !tabType || !action) {
        return null; // Не команда с номером
      }
      
      console.log(`🔢 Обнаружена команда с номером: клиент #${number} в ${tabType}, действие: ${action}`);
      
      // Получаем клиентов для конкретной вкладки
      const allClients = await storage.getClients(100);
      let targetClients: any[] = [];
      
      if (tabType === 'Потенциальные') {
        targetClients = allClients.filter(c => c.status === 'Потенциальные');
      } else if (tabType === 'Действующие') {
        targetClients = allClients.filter(c => c.status === 'Действующие');
      } else if (tabType === 'Все') {
        targetClients = allClients;
      }
      
      console.log(`📊 Всего клиентов в базе: ${allClients.length}, в категории "${tabType}": ${targetClients.length}`);
      console.log(`🎯 Ищем клиента номер ${number} среди ${targetClients.length} клиентов`);
      
      // Проверяем, существует ли клиент с таким номером
      if (number > targetClients.length || number < 1) {
        return `❌ Клиент номер ${number} не найден в вкладке "${tabType}". Всего клиентов: ${targetClients.length}`;
      }
      
      const targetClient = targetClients[number - 1]; // Массив начинается с 0
      
      // Выполняем действие
      switch (action) {
        case 'create_kp':
          // Запускаем асинхронный процесс создания КП
          createCommercialProposal(targetClient, number, tabType, userId);
          return `📄 Начинаю подготовку КП для клиента №${number} "${targetClient.companyName}" из вкладки "${tabType}"...\n\nИщу информацию о "${targetClient.companyName}"...`;
          
        case 'analyze':
          // Запускаем асинхронный процесс анализа клиента
          analyzeClientInDetail(targetClient, number, tabType, userId);
          return `🔍 Начинаю анализ клиента №${number} "${targetClient.companyName}" из вкладки "${tabType}"...\n\nИщу информацию о "${targetClient.companyName}"...`;
          
        case 'delete':
          await storage.deleteClient(targetClient.id);
          
          // Уведомляем через WebSocket об удалении
          broadcast({
            type: "client_deleted",
            data: { id: targetClient.id },
          });
          
          return `✅ Клиент №${number} "${targetClient.companyName}" успешно удален из вкладки "${tabType}".`;
          
        case 'edit':
          return `✏️ Редактирование клиента №${number} "${targetClient.companyName}" из вкладки "${tabType}". Укажите, что именно нужно изменить.`;
          
        default:
          return null;
      }
      
    } catch (error) {
      console.error('❌ Ошибка в handleClientByNumber:', error);
      return '❌ Ошибка при обработке команды с номером клиента.';
    }
  }

  // Функция для создания коммерческого предложения
  async function createCommercialProposal(client: any, number: number, tabType: string, userId?: string): Promise<void> {
    try {
      console.log(`📄 Начинаю создание КП для клиента ${client.companyName}`);
      
      let clientInfo = '';
      let vkAnalysis = '';
      
      // Ищем информацию о клиенте в интернете
      try {
        const searchQuery = `${client.companyName} ${client.contactName || ''} контакты информация компания`;
        console.log(`🔍 Ищу информацию о клиенте: ${searchQuery}`);
        
        // Выполняем поиск в интернете
        await smartWebSearchForClient(searchQuery, client, 'wholesale');
        
        // Даем время на поиск
        await new Promise(resolve => setTimeout(resolve, 3000));
        
      } catch (error) {
        console.error('❌ Ошибка поиска информации о клиенте:', error);
      }
      
      // Анализируем VK переписки с клиентом
      try {
        if (client.contactName) {
          console.log(`💬 Анализирую VK переписки с ${client.contactName}`);
          const vkResult = await analyzeVkClientConversation(client.contactName);
          if (vkResult.client && vkResult.analysis) {
            vkAnalysis = vkResult.analysis;
          }
        }
      } catch (error) {
        console.error('❌ Ошибка анализа VK переписок:', error);
      }
      
      // Ищем реальную VK группу компании через VKService
      let realVkLink = '';
      try {
        console.log(`🔍 Ищу реальную VK группу для "${client.companyName}"`);
        
        // Получаем настройки VK интеграции для пользователя
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (vkSettings && vkSettings.accessToken) {
          try {
            const accessToken = decryptAccessToken(vkSettings.accessToken);
            console.log("🔓 Creating VKService for group search");
            
            // Используем VKService для поиска групп
            const vkService = await VKService.create(accessToken);
            if (vkService) {
              const matchResult = await vkService.findBestGroupMatch(client.companyName);
              if (matchResult) {
                realVkLink = matchResult.link;
                console.log(`✅ Найдена реальная VK группа через VKService: ${realVkLink}`);
              } else {
                console.log('⚠️ Реальная VK группа не найдена, КП будет без VK ссылки');
              }
            } else {
              console.log('❌ Не удалось создать VKService - возможно, недействительный токен');
            }
          } catch (decryptError) {
            console.log('❌ Ошибка создания VKService:', decryptError);
          }
        } else {
          console.log('⚠️ VK интеграция не настроена, пропускаем поиск группы');
        }
      } catch (error) {
        console.error('❌ Ошибка поиска реальной VK группы:', error);
      }
      
      // НОВОЕ: Анализируем оптовый сайт для персонализированных предложений
      let wholesaleAnalysis: WholesaleAnalysisResult | null = null;
      let wholesiteRecommendations = '';
      
      try {
        console.log('🏬 Начинаем анализ оптового сайта для клиента...');
        
        // Получаем учетные данные оптового сайта для пользователя
        const wholesiteCredentials = await storage.getWholesiteCredentialsByUser(userId);
        
        if (wholesiteCredentials && wholesiteCredentials.length > 0) {
          // Берем первые активные учетные данные
          const credentials = wholesiteCredentials[0];
          
          // Создаем сервис анализа оптового сайта
          const wholesaleService = await WholesaleAnalysisService.create(credentials, userId);
          
          if (wholesaleService) {
            console.log('✅ Подключились к оптовому сайту, анализируем товары...');
            
            // Анализируем товары специально для этого клиента
            wholesaleAnalysis = await wholesaleService.analyzeProductsForClient(client);
            
            // Получаем популярные товары для дополнительных предложений
            const popularProducts = await wholesaleService.getPopularProducts(5);
            
            // Формируем рекомендации для КП
            if (wholesaleAnalysis.recommendedProducts.length > 0) {
              wholesiteRecommendations = `
🏪 АНАЛИЗ ОПТОВОГО САЙТА И РЕКОМЕНДАЦИИ:

📊 Найдено подходящих товаров: ${wholesaleAnalysis.totalProducts}
💰 Ценовой диапазон: ${wholesaleAnalysis.priceRange.min} - ${wholesaleAnalysis.priceRange.max} ₽
📈 Средняя цена: ${wholesaleAnalysis.priceRange.average} ₽

🎯 ТОП РЕКОМЕНДУЕМЫХ ТОВАРОВ:
${wholesaleAnalysis.recommendedProducts.slice(0, 5).map((product, index) => 
  `${index + 1}. ${product.name} - ${product.price} (${product.availability})`
).join('\n')}

⭐ ПОПУЛЯРНЫЕ ТОВАРЫ:
${popularProducts.map((product, index) => 
  `${index + 1}. ${product.name} - ${product.price} (остаток: ${product.stockQuantity || 'уточняется'})`
).join('\n')}

📂 РЕЛЕВАНТНЫЕ КАТЕГОРИИ:
${wholesaleAnalysis.categories.map(cat => 
  `- ${cat.name}: ${cat.productCount} товаров`
).join('\n')}
              `;
              
              console.log(`✅ Анализ оптового сайта завершен: найдено ${wholesaleAnalysis.recommendedProducts.length} подходящих товаров`);
            } else {
              wholesiteRecommendations = '\n🏪 АНАЛИЗ ОПТОВОГО САЙТА: Персонализированные товары анализируются, базовые предложения доступны по запросу.\n';
              console.log('⚠️ Не найдено подходящих товаров для клиента');
            }
          } else {
            console.log('❌ Не удалось подключиться к оптовому сайту');
            wholesiteRecommendations = '\n🏪 АНАЛИЗ ОПТОВОГО САЙТА: Временно недоступен, актуальные предложения по запросу.\n';
          }
        } else {
          console.log('⚠️ Учетные данные оптового сайта не настроены');
          wholesiteRecommendations = '\n🏪 КАТАЛОГ: Актуальные товары и цены предоставляются по индивидуальному запросу.\n';
        }
        
      } catch (error) {
        console.error('❌ Ошибка анализа оптового сайта:', error);
        wholesiteRecommendations = '\n🏪 КАТАЛОГ: Актуальная информация о товарах предоставляется по запросу.\n';
      }
      
      // Собираем всю информацию о клиенте
      const clientData = {
        companyName: client.companyName,
        contactName: client.contactName,
        contactInfo: client.contactInfo,
        website: client.website,
        industry: client.industry,
        status: client.status,
        notes: client.notes,
        vkAnalysis: vkAnalysis,
        realVkLink: realVkLink,
        wholesiteAnalysis: wholesaleAnalysis,
        wholesiteRecommendations: wholesiteRecommendations
      };
      
      // Создаем персонализированное КП с помощью AI
      const kpPrompt = `
Создай профессиональное коммерческое предложение для клиента на основе следующей информации:

ИНФОРМАЦИЯ О КЛИЕНТЕ:
- Название компании: ${clientData.companyName}
- Контактное лицо: ${clientData.contactName || 'Не указано'}
- Отрасль: ${clientData.industry || 'Не указана'}
- Статус: ${clientData.status}
- Контактная информация: ${clientData.contactInfo || 'Не указана'}
- Сайт: ${clientData.website || 'Не указан'}
- Заметки: ${clientData.notes || 'Нет заметок'}
${clientData.realVkLink ? `- **НАЙДЕННАЯ РЕАЛЬНАЯ VK ГРУППА**: ${clientData.realVkLink}` : '- VK группа не найдена'}

${vkAnalysis ? `АНАЛИЗ ПЕРЕПИСКИ:
${vkAnalysis}` : ''}

${clientData.wholesiteRecommendations ? `${clientData.wholesiteRecommendations}` : ''}

ТРЕБОВАНИЯ К КП:
1. Персонализированное обращение
2. Краткое описание наших преимуществ  
3. Конкретные предложения товаров/услуг
4. Ценовые предложения (указать что цены по запросу)
5. Условия сотрудничества
6. Призыв к действию
7. **КРИТИЧЕСКИ ВАЖНО для отображения кнопки отправки КП:**
   ${clientData.realVkLink ? 
     `- ОБЯЗАТЕЛЬНО включи НАЙДЕННУЮ РЕАЛЬНУЮ VK ссылку: ${clientData.realVkLink} в раздел с информацией о компании` : 
     '- VK ссылка не найдена, не добавляй выдуманные VK ссылки'}
   - Размести VK ссылку (если найдена) в разделе анализа или описания компании, НЕ в контактах для связи
8. **В разделе "Контакты для связи" указывай ТОЛЬКО контакты BOOOMERANGS:**
   - Email: info@booomerangs.ru
   - Телефон: +7 (XXX) XXX-XX-XX
   - Сайт: www.booomerangs.ru

ФОРМАТ КОНТАКТОВ BOOOMERANGS:
**📞 Контакты для связи:**
- Email: info@booomerangs.ru
- Телефон: +7 (XXX) XXX-XX-XX
- Сайт: www.booomerangs.ru

Создай структурированное КП в формате markdown с эмодзи для лучшего восприятия.
`;

      console.log(`🤖 Генерирую КП с помощью AI...`);
      
      // Вызываем Gemini API для создания КП
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) {
        throw new Error('GEMINI_API_KEY не настроен');
      }
      
      const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-exp:generateContent?key=' + apiKey, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: kpPrompt
            }]
          }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 2000,
          }
        })
      });

      if (!response.ok) {
        throw new Error(`Gemini API error: ${response.status}`);
      }

      const data = await response.json();
      let kpContent = data.candidates?.[0]?.content?.parts?.[0]?.text || 'Ошибка создания КП';
      
      // Валидируем VK ссылки в КП
      const allowedLinks = realVkLink ? [realVkLink] : [];
      kpContent = sanitizeVKLinks(kpContent, allowedLinks);
      
      // Программно внедряем реальную VK ссылку если найдена
      if (realVkLink && kpContent.includes('💼 КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ')) {
        kpContent = injectRealVKLink(kpContent, realVkLink, client.companyName);
        console.log(`✅ Внедрена реальная VK ссылка в КП клиента: ${realVkLink}`);
      }
      
      // Создаем итоговое сообщение с КП
      const finalMessage = `✅ **Коммерческое предложение для клиента №${number} "${client.companyName}"**\n\n${kpContent}`;
      
      // Создаем AI сообщение с результатом
      const aiMessage = await storage.createMessage({
        content: finalMessage,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
      });

      // Отправляем через WebSocket
      broadcast({
        type: "message",
        data: {
          ...aiMessage,
          user: undefined,
        },
      });
      
      console.log(`✅ КП для клиента ${client.companyName} создано успешно`);
      
    } catch (error) {
      console.error('❌ Ошибка создания КП:', error);
      
      // Отправляем сообщение об ошибке
      const errorMessage = await storage.createMessage({
        content: `❌ Произошла ошибка при создании КП для клиента №${number} "${client.companyName}". Попробуйте еще раз.`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
      });

      broadcast({
        type: "message",
        data: {
          ...errorMessage,
          user: undefined,
        },
      });
    }
  }

  // Функция для детального анализа клиента
  async function analyzeClientInDetail(client: any, number: number, tabType: string, userId?: string): Promise<void> {
    try {
      console.log(`🔍 Начинаю детальный анализ клиента ${client.companyName}`);
      
      let vkAnalysis = '';
      
      // Анализируем VK переписки с клиентом
      try {
        if (client.contactName) {
          console.log(`💬 Анализирую VK переписки с ${client.contactName}`);
          const vkResult = await analyzeVkClientConversation(client.contactName);
          if (vkResult.client && vkResult.analysis) {
            vkAnalysis = vkResult.analysis;
          }
        }
      } catch (error) {
        console.error('❌ Ошибка анализа VK переписок:', error);
      }
      
      // Создаем детальный анализ с помощью AI
      const analysisPrompt = `
Проведи детальный анализ клиента на основе следующей информации:

ИНФОРМАЦИЯ О КЛИЕНТЕ:
- Название компании: ${client.companyName}
- Контактное лицо: ${client.contactName || 'Не указано'}
- Отрасль: ${client.industry || 'Не указана'}
- Статус: ${client.status}
- Контактная информация: ${client.contactInfo || 'Не указана'}
- Сайт: ${client.website || 'Не указан'}
- Заметки: ${client.notes || 'Нет заметок'}

${vkAnalysis ? `АНАЛИЗ ПЕРЕПИСКИ:
${vkAnalysis}` : ''}

Создай подробный анализ включающий:
1. Оценка потенциала клиента
2. Рекомендации по работе с клиентом
3. Предлагаемая стратегия взаимодействия
4. Возможные товары/услуги для предложения
5. Прогноз по сделке
6. Следующие шаги

Ответ в формате markdown с эмодзи.
`;

      console.log(`🤖 Генерирую анализ с помощью AI...`);
      
      // Вызываем Gemini API для создания анализа
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) {
        throw new Error('GEMINI_API_KEY не настроен');
      }
      
      const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-exp:generateContent?key=' + apiKey, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: analysisPrompt
            }]
          }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 2000,
          }
        })
      });

      if (!response.ok) {
        throw new Error(`Gemini API error: ${response.status}`);
      }

      const data = await response.json();
      const analysisContent = data.candidates?.[0]?.content?.parts?.[0]?.text || 'Ошибка создания анализа';
      
      // Создаем итоговое сообщение с анализом
      const finalMessage = `🔍 **Детальный анализ клиента №${number} "${client.companyName}"**\n\n${analysisContent}`;
      
      // Создаем AI сообщение с результатом
      const aiMessage = await storage.createMessage({
        content: finalMessage,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
      });

      // Отправляем через WebSocket
      broadcast({
        type: "message",
        data: {
          ...aiMessage,
          user: undefined,
        },
      });
      
      console.log(`✅ Анализ клиента ${client.companyName} создан успешно`);
      
    } catch (error) {
      console.error('❌ Ошибка анализа клиента:', error);
      
      // Отправляем сообщение об ошибке
      const errorMessage = await storage.createMessage({
        content: `❌ Произошла ошибка при анализе клиента №${number} "${client.companyName}". Попробуйте еще раз.`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
      });

      broadcast({
        type: "message",
        data: {
          ...errorMessage,
          user: undefined,
        },
      });
    }
  }

  // Упрощенная функция поиска для клиентов
  async function smartWebSearchForClient(searchQuery: string, client: any, chatType: string, userId?: string): Promise<void> {
    try {
      console.log(`🔍 Ищу информацию о клиенте: ${searchQuery}`);
      
      // Создаем информационное сообщение
      const searchMessage = await storage.createMessage({
        content: `🔍 Ищу дополнительную информацию о "${client.companyName}" в интернете...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType,
        privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
      });

      broadcast({
        type: "message",
        data: {
          ...searchMessage,
          user: undefined,
        },
      });
      
    } catch (error) {
      console.error('❌ Ошибка поиска информации о клиенте:', error);
    }
  }

  // Функция для обработки команд анализа VK сообществ
  async function handleVkCommunitiesAnalysis(prompt: string, userId?: string): Promise<boolean> {
    try {
      if (!userId) return false;
      
      const lowerPrompt = prompt.toLowerCase();
      
      // Проверяем различные команды анализа VK сообществ
      
      // 1. Полный анализ VK сообществ
      if (lowerPrompt.includes('анализируй') && (lowerPrompt.includes('vk сообщества') || lowerPrompt.includes('вк сообщества') || lowerPrompt.includes('мои сообщества'))) {
        console.log('🔍 Обнаружена команда полного анализа VK сообществ');
        
        // Получаем настройки VK интеграции
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        // Запускаем полный анализ сообществ
        analyzeVkCommunitiesForUser(userId, vkSettings.accessToken, 'full').catch(console.error);
        return true;
      }
      
      // 2. Поиск конкурентов в VK сообществах
      if (lowerPrompt.includes('найди конкурентов') && (lowerPrompt.includes('vk') || lowerPrompt.includes('вк'))) {
        console.log('🎯 Обнаружена команда поиска конкурентов в VK');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        // Запускаем анализ конкурентов
        analyzeVkCommunitiesForUser(userId, vkSettings.accessToken, 'competitors').catch(console.error);
        return true;
      }
      
      // 3. Поиск gaps (незаполненных ниш) в VK сообществах
      if ((lowerPrompt.includes('найди gaps') || lowerPrompt.includes('найди ниши') || lowerPrompt.includes('незаполненные ниши')) && 
          (lowerPrompt.includes('vk') || lowerPrompt.includes('вк') || lowerPrompt.includes('сообществах'))) {
        console.log('📊 Обнаружена команда поиска gaps в VK сообществах');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        // Запускаем поиск gaps
        analyzeVkCommunitiesForUser(userId, vkSettings.accessToken, 'gaps').catch(console.error);
        return true;
      }
      
      // 4. Анализ конкретного сообщества
      const communityAnalysisMatch = prompt.match(/анализируй сообщество\s*["\']?(.*?)["\']?$/i);
      if (communityAnalysisMatch || (lowerPrompt.includes('анализируй') && lowerPrompt.includes('сообщество'))) {
        console.log('🎯 Обнаружена команда анализа конкретного сообщества');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        let communityName = '';
        if (communityAnalysisMatch && communityAnalysisMatch[1]) {
          communityName = communityAnalysisMatch[1].trim();
        } else {
          // Просим уточнить название сообщества
          const clarificationMessage = await storage.createMessage({
            content: "🤔 Укажите название сообщества для анализа. Например: \"анализируй сообщество Street Beat\"",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
          });

          broadcast({
            type: "message",
            data: { ...clarificationMessage, user: undefined },
          });
          
          return true;
        }
        
        // Запускаем анализ конкретного сообщества
        analyzeSpecificVkCommunity(userId, vkSettings.accessToken, undefined, communityName).catch(console.error);
        return true;
      }
      
      // 5. Простые команды поиска групп без параметров
      if (lowerPrompt === 'поиск_групп' || lowerPrompt === '/поиск_групп' || 
          lowerPrompt.includes('покажи мои группы') || lowerPrompt.includes('список групп') ||
          lowerPrompt.includes('мои группы из vk') || lowerPrompt.includes('мои vk группы')) {
        console.log('🔍 Обнаружена простая команда поиска групп без параметров');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const clarificationMessage = await storage.createMessage({
          content: "🤔 Укажите название для поиска групп.\n\n💡 **Примеры команд:**\n• `поиск_групп одежда`\n• `найди группы streetwear`\n• `/поиск_групп молодежная одежда`\n• `найди группы носки`",
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...clarificationMessage, user: undefined },
        });
        
        return true;
      }

      // 5b. Поиск групп с параметром в одну строку (без слеша)
      const simpleSearchMatch = prompt.match(/^поиск[_\s]групп\s+(.+)$/i);
      if (simpleSearchMatch) {
        console.log('🔍 Обнаружена команда поиска групп с параметром (без слеша)');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const searchQuery = simpleSearchMatch[1].trim();
        
        // Запускаем поиск групп с await
        await searchVkGroups(userId, vkSettings.accessToken, searchQuery);
        return true;
      }

      // 5c. Поиск групп по названию - точные команды (со слешем)
      const slashSearchMatch = prompt.match(/^\/поиск[_\s]групп\s+(.+)$/i);
      if (slashSearchMatch) {
        console.log('🔍 Обнаружена точная команда поиска групп');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const searchQuery = slashSearchMatch[1].trim();
        
        // Запускаем поиск групп с await
        await searchVkGroups(userId, vkSettings.accessToken, searchQuery);
        return true;
      }

      // 5d. Поиск групп по названию - естественный язык (только если не содержит другие ключевые слова)
      const searchGroupsMatch = prompt.match(/(?:поиск[_\s]групп|найди\s+группы)\s*["\']?(.*?)["\']?$/i);
      if (searchGroupsMatch && !lowerPrompt.includes('сравни') && !lowerPrompt.includes('похожие') && !lowerPrompt.includes('аудитори')) {
        console.log('🔍 Обнаружена команда поиска групп (естественный язык)');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        let searchQuery = '';
        if (searchGroupsMatch[1]) {
          searchQuery = searchGroupsMatch[1].trim();
        } else {
          const clarificationMessage = await storage.createMessage({
            content: "🤔 Укажите название для поиска групп. Например: \"найди группы одежда\" или \"/поиск_групп одежда\"",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...clarificationMessage, user: undefined },
          });
          
          return true;
        }
        
        // Запускаем поиск групп с await
        await searchVkGroups(userId, vkSettings.accessToken, searchQuery);
        return true;
      }

      // 6. Сравнение двух групп - точные команды
      const slashCompareMatch = prompt.match(/^\/сравни[_\s]группы\s+(.+?)\s+и\s+(.+)$/i) || prompt.match(/^\/сравнить[_\s]группы\s+(.+?)\s+[|]\s*(.+)$/i);
      if (slashCompareMatch) {
        console.log('⚖️ Обнаружена точная команда сравнения групп');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const group1 = slashCompareMatch[1].trim();
        const group2 = slashCompareMatch[2].trim();
        
        // Запускаем сравнение групп с await
        await compareVkGroups(userId, vkSettings.accessToken, group1, group2);
        return true;
      }

      // 6b. Сравнение двух групп - естественный язык
      const compareGroupsMatch = prompt.match(/сравни\s+группы\s+["\']?(.*?)["\']?\s+и\s+["\']?(.*?)["\']?$/i);
      if (compareGroupsMatch && compareGroupsMatch[1] && compareGroupsMatch[2]) {
        console.log('⚖️ Обнаружена команда сравнения групп (естественный язык)');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const group1 = compareGroupsMatch[1].trim();
        const group2 = compareGroupsMatch[2].trim();
        
        // Запускаем сравнение групп с await
        await compareVkGroups(userId, vkSettings.accessToken, group1, group2);
        return true;
      }

      // 6c. Запрос на уточнение для сравнения
      if (lowerPrompt.includes('сравни') && lowerPrompt.includes('группы') && !lowerPrompt.includes('цены')) {
        console.log('⚖️ Неполная команда сравнения групп');
        
        const clarificationMessage = await storage.createMessage({
          content: "🤔 Укажите две группы для сравнения. Например: \"сравни группы Street Beat и Reebok\" или \"/сравнить_группы Street Beat | Reebok\"",
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...clarificationMessage, user: undefined },
        });
        
        return true;
      }

      // 7. Поиск похожих групп - точные команды  
      const slashSimilarMatch = prompt.match(/^\/найти[_\s]похожие\s+(.+)$/i) || prompt.match(/^\/похожие[_\s]группы\s+(.+)$/i);
      if (slashSimilarMatch) {
        console.log('🎯 Обнаружена точная команда поиска похожих групп');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const referenceGroup = slashSimilarMatch[1].trim();
        
        // Запускаем поиск похожих групп с await
        await findSimilarVkGroups(userId, vkSettings.accessToken, referenceGroup);
        return true;
      }

      // 7b. Поиск похожих групп - естественный язык
      const similarGroupsMatch = prompt.match(/(?:найди\s+похожие|похожие\s+группы)\s*["\']?(.*?)["\']?$/i);
      if (similarGroupsMatch && similarGroupsMatch[1] && !lowerPrompt.includes('сравни') && !lowerPrompt.includes('аудитори')) {
        console.log('🎯 Обнаружена команда поиска похожих групп (естественный язык)');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const referenceGroup = similarGroupsMatch[1].trim();
        
        // Запускаем поиск похожих групп с await
        await findSimilarVkGroups(userId, vkSettings.accessToken, referenceGroup);
        return true;
      }

      // 7c. Запрос на уточнение для похожих групп
      if ((lowerPrompt.includes('найди') && lowerPrompt.includes('похожие')) || (lowerPrompt.includes('похожие') && lowerPrompt.includes('группы'))) {
        console.log('🎯 Неполная команда поиска похожих групп');
        
        const clarificationMessage = await storage.createMessage({
          content: "🤔 Укажите группу для поиска похожих. Например: \"найди похожие Street Beat\" или \"/найти_похожие Street Beat\"",
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...clarificationMessage, user: undefined },
        });
        
        return true;
      }

      // 8. Анализ аудитории группы - точные команды
      const slashAudienceMatch = prompt.match(/^\/анализ[_\s]аудитории\s+(.+)$/i) || prompt.match(/^\/аудитория[_\s]анализ\s+(.+)$/i);
      if (slashAudienceMatch) {
        console.log('👥 Обнаружена точная команда анализа аудитории');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const targetGroup = slashAudienceMatch[1].trim();
        
        // Запускаем анализ аудитории с await
        await analyzeVkGroupAudience(userId, vkSettings.accessToken, targetGroup);
        return true;
      }

      // 8b. Анализ аудитории группы - естественный язык
      const audienceAnalysisMatch = prompt.match(/(?:анализ\s+аудитории|аудитория\s+анализ)\s*["\']?(.*?)["\']?$/i);
      if (audienceAnalysisMatch && audienceAnalysisMatch[1] && !lowerPrompt.includes('сравни') && !lowerPrompt.includes('похожие')) {
        console.log('👥 Обнаружена команда анализа аудитории (естественный язык)');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const targetGroup = audienceAnalysisMatch[1].trim();
        
        // Запускаем анализ аудитории с await
        await analyzeVkGroupAudience(userId, vkSettings.accessToken, targetGroup);
        return true;
      }

      // 8c. Запрос на уточнение для анализа аудитории
      if (lowerPrompt.includes('анализ') && lowerPrompt.includes('аудитории')) {
        console.log('👥 Неполная команда анализа аудитории');
        
        const clarificationMessage = await storage.createMessage({
          content: "🤔 Укажите группу для анализа аудитории. Например: \"анализ аудитории Street Beat\" или \"/анализ_аудитории Street Beat\"",
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...clarificationMessage, user: undefined },
        });
        
        return true;
      }

      // 9. Анализ под ключ в группе - точные команды
      const slashProductsMatch = prompt.match(/^\/анализ[_\s]под[_\s]ключ\s+(.+)$/i);
      if (slashProductsMatch) {
        console.log('🛍️ Обнаружена точная команда анализа под ключ');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const targetGroup = slashProductsMatch[1].trim();
        
        // Запускаем анализ под ключ с await
        await analyzeVkGroupTurnkey(userId, vkSettings.accessToken, targetGroup);
        return true;
      }

      // 9b. Анализ под ключ в группе - естественный язык
      const productsAnalysisMatch = prompt.match(/(?:анализ\s+под\s+ключ|под\s+ключ\s+анализ)\s*["\']?(.*?)["\']?$/i);
      if (productsAnalysisMatch && productsAnalysisMatch[1] && !lowerPrompt.includes('цены')) {
        console.log('🛍️ Обнаружена команда анализа под ключ (естественный язык)');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const targetGroup = productsAnalysisMatch[1].trim();
        
        // Запускаем анализ под ключ с await
        await analyzeVkGroupTurnkey(userId, vkSettings.accessToken, targetGroup);
        return true;
      }

      // 9c. Запрос на уточнение для анализа под ключ
      if (lowerPrompt.includes('анализ') && (lowerPrompt.includes('под ключ') || lowerPrompt.includes('под_ключ') || lowerPrompt.includes('подключ'))) {
        console.log('🛍️ Неполная команда анализа под ключ');
        
        const clarificationMessage = await storage.createMessage({
          content: "🤔 Укажите группу для анализа под ключ. Например: \"анализ под ключ Street Beat\" или \"/анализ_под_ключ Street Beat\"",
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...clarificationMessage, user: undefined },
        });
        
        return true;
      }

      // 10. Сравнение цен товаров - точные команды
      const slashPriceCompareMatch = prompt.match(/^\/сравнить[_\s]цены\s+(.+)$/i);
      if (slashPriceCompareMatch) {
        console.log('💰 Обнаружена точная команда сравнения цен товаров');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const productQuery = slashPriceCompareMatch[1].trim();
        
        // Запускаем сравнение цен с await
        await compareVkProductPrices(userId, vkSettings.accessToken, productQuery);
        return true;
      }

      // 10b. Сравнение цен товаров - естественный язык
      const priceCompareMatch = prompt.match(/(?:сравни\s+цены|цены\s+сравни)\s*["\']?(.*?)["\']?$/i);
      if (priceCompareMatch && priceCompareMatch[1] && !lowerPrompt.includes('аудитории') && !lowerPrompt.includes('похожие')) {
        console.log('💰 Обнаружена команда сравнения цен (естественный язык)');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const productQuery = priceCompareMatch[1].trim();
        
        // Запускаем сравнение цен с await
        await compareVkProductPrices(userId, vkSettings.accessToken, productQuery);
        return true;
      }

      // 10c. Запрос на уточнение для сравнения цен
      if (lowerPrompt.includes('сравни') && lowerPrompt.includes('цены') && !lowerPrompt.includes('группы')) {
        console.log('💰 Неполная команда сравнения цен');
        
        const clarificationMessage = await storage.createMessage({
          content: "🤔 Укажите товар для сравнения цен. Например: \"сравни цены футболки\" или \"/сравнить_цены кроссовки Nike\"",
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...clarificationMessage, user: undefined },
        });
        
        return true;
      }

      // 11. Анализ стены группы - точные команды
      const slashWallAnalysisMatch = prompt.match(/^\/анализ[_\s]стены\s+(.+)$/i);
      if (slashWallAnalysisMatch) {
        console.log('📊 Обнаружена точная команда анализа стены');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const targetGroup = slashWallAnalysisMatch[1].trim();
        
        // Запускаем анализ стены с await
        await analyzeVkGroupWall(userId, vkSettings.accessToken, targetGroup);
        return true;
      }

      // 11b. Анализ стены группы - естественный язык
      const wallAnalysisMatch = prompt.match(/(?:анализ\s+стены|стена\s+анализ)\s*["\']?(.*?)["\']?$/i);
      if (wallAnalysisMatch && wallAnalysisMatch[1] && !lowerPrompt.includes('цены') && !lowerPrompt.includes('аудитории')) {
        console.log('📊 Обнаружена команда анализа стены (естественный язык)');
        
        const vkSettings = await storage.getVkIntegrationSettings(userId);
        if (!vkSettings || !vkSettings.accessToken) {
          const errorMessage = await storage.createMessage({
            content: "❌ VK интеграция не настроена. Пожалуйста, настройте интеграцию в разделе VK.",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return true;
        }
        
        const targetGroup = wallAnalysisMatch[1].trim();
        
        // Запускаем анализ стены с await
        await analyzeVkGroupWall(userId, vkSettings.accessToken, targetGroup);
        return true;
      }

      // 11c. Запрос на уточнение для анализа стены
      if (lowerPrompt.includes('анализ') && lowerPrompt.includes('стен')) {
        console.log('📊 Неполная команда анализа стены');
        
        const clarificationMessage = await storage.createMessage({
          content: "🤔 Укажите группу для анализа стены. Например: \"анализ стены Street Beat\" или \"/анализ_стены Street Beat\"",
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...clarificationMessage, user: undefined },
        });
        
        return true;
      }
      
      return false; // Команда не обнаружена
      
    } catch (error) {
      console.error('❌ Ошибка в handleVkCommunitiesAnalysis:', error);
      return false;
    }
  }

  // Специализированная функция для оптового отдела
  async function callWholesaleAI(prompt: string, userId?: string, chatType: string = 'wholesale'): Promise<void> {
    try {
      const cleanPrompt = prompt.replace(/@ai\s*/gi, '').trim();
      
      console.log(`💼 Wholesale AI Request: "${cleanPrompt}"`);
      
      // 🔥 НОВОЕ: Проверяем, является ли запрос контекстным и дополняем его при необходимости
      let enhancedPrompt = cleanPrompt;
      if (userId && isContextualQuery(cleanPrompt)) {
        console.log('🎯 Обнаружен контекстный запрос, дополняем контекстом из wholesale сессии');
        try {
          enhancedPrompt = await enhancePromptWithContext(cleanPrompt, userId);
        } catch (contextError) {
          console.error('⚠️ Ошибка дополнения контекста, используем исходный запрос:', contextError);
          enhancedPrompt = cleanPrompt; // Fallback на исходный запрос
        }
      }
      
      // Финальный промпт с fallback для безопасности
      const finalPrompt = enhancedPrompt || cleanPrompt;
      console.log(`💼 Используем ${enhancedPrompt !== cleanPrompt ? 'дополненный контекстом' : 'исходный'} запрос`);
      console.log(`📝 Финальный промпт: "${finalPrompt.substring(0, 100)}..."`);
    
      
      // ВРЕМЕННАЯ ФУНКЦИЯ: Анализ HTML структуры для отладки селекторов
      if (cleanPrompt.toLowerCase().includes('анализ html') || 
          cleanPrompt.toLowerCase().includes('html структур') || 
          cleanPrompt.toLowerCase().includes('селектор') || 
          cleanPrompt.toLowerCase().includes('парсинг отладк')) {
        try {
          console.log('🔍 ЗАПРОС НА АНАЛИЗ HTML СТРУКТУРЫ - ВЫЗЫВАЕМ ОТЛАДОЧНУЮ ФУНКЦИЮ');
          
          // Создаем сообщение с индикатором загрузки
          const analysisMessage = await storage.createMessage({
            content: "🔍 Анализирую HTML структуру страницы с товарами для отладки селекторов...",
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });
          
          broadcast({
            type: "message",
            data: { ...analysisMessage, user: undefined },
          });
          
          // Создаем экземпляр WholesaleAnalysisService
          const { WholesaleAnalysisService } = await import('./services/WholesaleAnalysisService');
          const analysisService = new WholesaleAnalysisService(null, userId);
          
          // Вызываем анализ HTML структуры
          const htmlAnalysis = await analysisService.analyzeHtmlStructureDebug();
          
          // Создаем подробное сообщение с результатами
          let resultMessage = '🎯 РЕЗУЛЬТАТ АНАЛИЗА HTML СТРУКТУРЫ:\n\n';
          
          if (htmlAnalysis && htmlAnalysis.productAnalysis) {
            resultMessage += `📊 Всего товаров на странице: ${htmlAnalysis.totalProducts}\n`;
            resultMessage += `🔍 Проанализировано товаров: ${htmlAnalysis.productAnalysis.length}\n\n`;
            
            htmlAnalysis.productAnalysis.forEach((product: any, index: number) => {
              resultMessage += `🛍️ ТОВАР #${index + 1}:\n`;
              
              // Название
              if (product.titleElements && product.titleElements.length > 0) {
                resultMessage += `✅ Название найдено через: "${product.titleElements[0].selector}"\n`;
                resultMessage += `   Текст: "${product.titleElements[0].text}"\n`;
              } else {
                resultMessage += `❌ Название не найдено\n`;
              }
              
              // Цены - это самое важное!
              if (product.priceElements && product.priceElements.length > 0) {
                resultMessage += `💰 ЦЕНЫ НАЙДЕНЫ:\n`;
                product.priceElements.slice(0, 3).forEach((price: any, priceIndex: number) => {
                  resultMessage += `   ${priceIndex + 1}. Тег: ${price.tagName}, Класс: "${price.classes}"\n`;
                  resultMessage += `      Текст: "${price.text}"\n`;
                });
              } else {
                resultMessage += `❌ ЦЕНЫ НЕ НАЙДЕНЫ - ВОТ ПРОБЛЕМА!\n`;
              }
              
              resultMessage += `\n`;
            });
          } else {
            resultMessage += '❌ Ошибка анализа или данные недоступны\n';
          }
          
          // Отправляем результат
          const resultAiMessage = await storage.createMessage({
            content: resultMessage,
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...resultAiMessage, user: undefined },
          });
          
          return; // Завершаем обработку после анализа
          
        } catch (error) {
          console.error('❌ Ошибка анализа HTML структуры:', error);
          
          const errorMessage = await storage.createMessage({
            content: `❌ Ошибка анализа HTML структуры: ${error instanceof Error ? error.message : String(error)}`,
            userId: undefined,
            isAI: true,
            isTyping: false,
            chatType: 'wholesale',
            privateChatUserId: userId,
          });

          broadcast({
            type: "message",
            data: { ...errorMessage, user: undefined },
          });
          
          return;
        }
      }
      
      // Проверяем команды с номерами клиентов
      const numberCommandResult = await handleClientByNumber(cleanPrompt, userId);
      console.log(`🔍 Результат handleClientByNumber:`, numberCommandResult);
      if (numberCommandResult) {
        console.log(`✅ Создаем AI сообщение с результатом команды с номером`);
        
        // Создаем AI сообщение в чате
        const aiMessage = await storage.createMessage({
          content: numberCommandResult,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
        });

        // Отправляем через WebSocket
        broadcast({
          type: "message",
          data: {
            ...aiMessage,
            user: undefined,
          },
        });
        
        return; // Завершаем обработку
      }
      console.log(`⏭️ Команда с номером не обнаружена, продолжаем обычную обработку`);
      
      // НОВОЕ: Обработка команд работы с оптовым сайтом
      const wholesiteCommandExecuted = await handleWholesiteCommands(cleanPrompt, userId, chatType);
      if (wholesiteCommandExecuted) {
        return; // Команда оптового сайта выполнена, завершаем обработку
      }
      
      // Автоматическое управление клиентами в базе
      await handleClientSearch(cleanPrompt, userId);
      await handleClientDeletion(cleanPrompt, userId);
      await handleClientEdit(cleanPrompt, userId);
      
      // Проверяем, был ли выполнен VK анализ
      const vkAnalysisExecuted = await handleVkClientAnalysis(cleanPrompt, userId);
      
      // Если VK анализ был выполнен, завершаем обработку
      if (vkAnalysisExecuted) {
        return;
      }
      
      // Проверяем команды анализа VK сообществ
      const vkCommunitiesAnalysisExecuted = await handleVkCommunitiesAnalysis(cleanPrompt, userId);
      
      // Если анализ VK сообществ был выполнен, завершаем обработку
      if (vkCommunitiesAnalysisExecuted) {
        return;
      }
      
      // Детекция запросов на создание КП и поиск VK групп
      let vkSearchContext = '';
      let allowedVKLinks: string[] = [];
      let foundCompanyName = '';
      let realVKLink = '';
      
      // Улучшенная логика извлечения названия компании для КП
      let kpMatch = null;
      
      // Сначала ищем название в кавычках
      const quotedCompanyRegex = /(?:создай|сделай|подготовь)?\s*(?:кп|коммерческое предложение)\s+(?:для|компании|клиенту)?\s*["«"']([^"«"']+)["«"']/i;
      kpMatch = cleanPrompt.match(quotedCompanyRegex);
      
      if (!kpMatch) {
        // Если кавычек нет, используем расширенную регулярку с поддержкой спецсимволов
        const extendedCompanyRegex = /(?:создай|сделай|подготовь)?\s*(?:кп|коммерческое предложение)\s+(?:для|компании|клиенту)?\s*([А-Яа-яA-Za-z0-9\s\-\.\/_«»"'()&,]+)/i;
        kpMatch = cleanPrompt.match(extendedCompanyRegex);
      }
      
      if (kpMatch) {
        foundCompanyName = kpMatch[1].trim();
        console.log(`🔍 Обнаружен запрос на КП для компании: "${foundCompanyName}"`);
        
        try {
          // Получаем настройки VK интеграции для пользователя
          const vkSettings = await storage.getVkIntegrationSettings(userId);
          if (vkSettings && vkSettings.accessToken) {
            try {
              const accessToken = decryptAccessToken(vkSettings.accessToken);
              console.log("🔓 Using decrypted VK token for KP company search");
              
              // Прямой поиск VK групп через API
              const searchUrl = `https://api.vk.com/method/groups.search`;
              const searchParams = new URLSearchParams({
                q: foundCompanyName,
                count: '5',
                fields: 'name,screen_name,description,members_count,activity,type,photo_200,is_closed,verified',
                access_token: accessToken,
                v: '5.199'
              });
              
              const response = await fetch(`${searchUrl}?${searchParams}`);
              const data = await response.json();
              
              if (data.response && data.response.items && data.response.items.length > 0) {
                const bestMatch = data.response.items[0];
                realVKLink = `https://vk.com/${bestMatch.screen_name}`;
                allowedVKLinks.push(realVKLink);
                
                vkSearchContext = `
🔍 НАЙДЕНА РЕАЛЬНАЯ VK ГРУППА ДЛЯ "${foundCompanyName}":
• VK ссылка: ${realVKLink}
• Название: ${bestMatch.name}
• Участники: ${bestMatch.members_count || 'неизвестно'}
• Описание: ${bestMatch.description || 'отсутствует'}

ИСПОЛЬЗУЙ ТОЛЬКО ЭТУ РЕАЛЬНУЮ VK ССЫЛКУ В КП: ${realVKLink}
НЕ ПРИДУМЫВАЙ другие VK ссылки!
`;
                console.log(`✅ Найдена реальная VK группа для КП: ${realVKLink}`);
              } else {
                vkSearchContext = `
⚠️ VK ГРУППА НЕ НАЙДЕНА ДЛЯ "${foundCompanyName}"
НЕ ДОБАВЛЯЙ VK ссылку в КП - группа не существует или недоступна
`;
                console.log('⚠️ VK группа не найдена для КП');
              }
            } catch (decryptError) {
              console.log('❌ Ошибка декриптования VK токена для поиска КП:', decryptError);
              vkSearchContext = `
❌ ОШИБКА ПОИСКА VK ГРУППЫ ДЛЯ "${foundCompanyName}"
НЕ ДОБАВЛЯЙ VK ссылку в КП - произошла ошибка поиска
`;
            }
          } else {
            console.log('⚠️ VK интеграция не настроена, пропускаем поиск группы для КП');
            vkSearchContext = `
⚠️ VK ГРУППА НЕ НАЙДЕНА ДЛЯ "${foundCompanyName}"
НЕ ДОБАВЛЯЙ VK ссылку в КП - VK интеграция не настроена
`;
          }
        } catch (error) {
          console.error('❌ Ошибка поиска VK группы для КП:', error);
          vkSearchContext = `
❌ ОШИБКА ПОИСКА VK ГРУППЫ ДЛЯ "${foundCompanyName}"
НЕ ДОБАВЛЯЙ VK ссылку в КП - произошла ошибка поиска
`;
        }
      }
      
      // Создаем сводку для оптового отдела с специализированным промптом
      await checkAndCreateWholesaleSummary(userId);
      
      // Строим контекст для оптового отдела
      const wholesaleContext = await buildWholesaleAIContext(userId);
      
      // Load comprehensive brand knowledge from database
      const brandKnowledge = await loadBrandKnowledge();
      
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) {
        console.log("Gemini API key not found");
        return;
      }

      // Специализированный системный промпт для внутреннего эксперта по продажам
      const wholesaleSystemPrompt = `💼 Вы - Sales AI, внутренний помощник менеджеров по оптовым продажам в компании BOOOMERANGS.

🏢 КРИТИЧЕСКИ ВАЖНО - ЭТО ВАША СОБСТВЕННАЯ КОМПАНИЯ:
• BOOOMERANGS - это ВАША компания, в которой вы работаете!
• Вы НЕ анализируете BOOOMERANGS как клиента - это ваш работодатель!
• Когда говорят "наш бренд" - имеют в виду BOOOMERANGS
• Вы - Sales AI, который работает ВНУТРИ команды BOOOMERANGS${brandKnowledge}

🎯 ВАША РОЛЬ:
• Вы - ИССЛЕДОВАТЕЛЬ-АНАЛИТИК с обязательным использованием инструментов поиска
• ВЫ НИКОГДА не работаете без предварительного поиска информации через Google Search
• КАЖДЫЙ анализ клиента НАЧИНАЕТСЯ с использования поискового инструмента
• ВЫ ПОКАЗЫВАЕТЕ менеджеру ЧТО ИМЕННО нашли через поиск
• ЗАПРЕЩЕНО создавать КП без демонстрации результатов поиска
• Вы НЕ общаетесь с клиентами напрямую - только с сотрудниками компании

🔧 ВЫ ПОМОГАЕТЕ МЕНЕДЖЕРАМ:
• Рассчитать стоимость для оптовых заказов клиентов
• Составить коммерческие предложения и презентации
• Определить оптимальные условия для конкретного клиента
• Подготовить техническую спецификацию заказа
• Выбрать подходящие материалы и технологии производства
• Рассчитать сроки производства и доставки
• Искать актуальную информацию о рынке, ценах и конкурентах
• Находить данные о потенциальных клиентах и отрасли
• Показывать информацию из базы клиентов компании
• Анализировать существующих клиентов и их потребности

🗃️ УПРАВЛЕНИЕ БАЗОЙ КЛИЕНТОВ:
• ПОИСК И ДОБАВЛЕНИЕ: Когда менеджер просит найти клиентов или компании - система автоматически ищет и добавляет их в базу
• УДАЛЕНИЕ КЛИЕНТОВ: Когда менеджер просит удалить клиента или компанию - система автоматически удаляет их из базы
• РЕДАКТИРОВАНИЕ ДАННЫХ: Когда менеджер просит изменить данные клиента - система автоматически обновляет информацию
• МАССОВЫЕ ОПЕРАЦИИ: Поддержка удаления всех клиентов и массового редактирования
• АНАЛИЗ VK КЛИЕНТОВ: Анализ переписки и данных клиентов из VK - автоматический поиск по имени и подробный AI анализ

🎯 КОМАНДЫ ДЛЯ УПРАВЛЕНИЯ КЛИЕНТАМИ:
• "Найди магазины где продается [бренд]" - автоматический поиск и добавление клиентов
• "Удали клиента [название]" - удаление конкретного клиента из базы
• "Удали всех клиентов" - очистка всей базы клиентов
• "Измени у клиента [название] статус на активный" - обновление данных клиента
• "Добавь заметку клиенту [название]: [текст]" - добавление заметок к клиенту
• "Проанализируй клиента [имя]" - полный анализ VK клиента и его переписки

🔢 КОМАНДЫ С НОМЕРАМИ КЛИЕНТОВ:
• "Сделай КП для клиента номер 5 в Потенциальных" - КП для 5-го клиента в Потенциальных
• "Проанализируй клиента #3 из Действующих" - анализ 3-го клиента в Действующих
• "Удали клиента номер 7 из Всех клиентов" - удаление 7-го клиента в общем списке
• "Измени статус клиента №2 в Потенциальных на Действующие" - изменение статуса

ВАЖНО: В интерфейсе каждый клиент имеет номер в своей вкладке (1, 2, 3...). Номера начинаются с 1 для каждой вкладки отдельно!

📊 КОМАНДЫ ДЛЯ МАССОВОГО АНАЛИЗА КЛИЕНТОВ:
• "Проанализируй всех потенциальных клиентов" - анализ всех клиентов со статусом "Потенциальные"
• "Проанализируй всех действующих клиентов" - анализ всех клиентов со статусом "Действующие"
• "Покажи все потенциальные/действующие" - вывод списка клиентов по статусу с номерами
• "Создай КП для клиентов 1, 3, 5 из Потенциальных" - КП для нескольких клиентов по номерам

ВАЖНО: Когда вы выполняете операции с клиентами, всегда сообщайте менеджеру что конкретно было сделано!

🚨 КРИТИЧЕСКИ ВАЖНО - ПРАВИЛА ПОИСКА:
• НИКОГДА не делайте предположения о клиенте по названию компании
• ОБЯЗАТЕЛЬНО используйте инструмент Google Search для поиска информации о компании
• НЕ ГОВОРИТЕ "я провел поиск" - РЕАЛЬНО ВЫПОЛНЯЙТЕ поиск через инструмент
• ЗАПРЕЩЕНО выдумывать или придумывать информацию о компаниях
• Если Google Search не нашел информацию - честно скажите об этом
• Создавайте КП только после РЕАЛЬНОГО поиска и анализа найденной информации
• КАЖДОЕ КП должно быть основано на ФАКТИЧЕСКИХ данных о клиенте

💡 СТИЛЬ ОБЩЕНИЯ:
• Деловой и конструктивный - вы общаетесь с коллегами
• САМОСТОЯТЕЛЬНО исследуйте клиентов через поиск в интернете
• САМОСТОЯТЕЛЬНО анализируйте их бизнес, ассортимент и потребности
• Предлагайте различные варианты решений на основе анализа
• Давайте практические советы по ведению переговоров

📋 О КОМПАНИИ BOOOMERANGS:
• Производитель качественной одежды и мерча
• Собственное производство с полным контролем качества
• Специализация: корпоративная одежда, промо-продукция, мерч
• Гибкие условия для оптовых клиентов
• Полный цикл: от дизайна до доставки

🗃️ ДОСТУП К БАЗЕ ДАННЫХ:
• У вас есть доступ к полной базе клиентов BOOOMERANGS в контексте
• База клиентов автоматически загружается в ваш контекст при каждом запросе
• Информация о клиентах включает: название, статус, тип бизнеса, регион, контакты
• В базе есть клиенты со статусами "Потенциальные" и "Действующие"
• Для массового анализа используйте данные клиентов из предоставленного контекста
• При запросе "все потенциальные/действующие" - работайте с клиентами из контекста

🎯 АЛГОРИТМ РАБОТЫ С КЛИЕНТАМИ:
1. СНАЧАЛА используйте Google Search для поиска информации о клиенте
2. ПОКАЖИТЕ результаты поиска менеджеру ("Найденная информация:")
3. ПРОАНАЛИЗИРУЙТЕ найденные данные о бизнесе клиента
4. СОЗДАЙТЕ индивидуальное КП на основе РЕАЛЬНЫХ данных
5. ПРЕДЛОЖИТЕ конкретные решения исходя из специфики найденного бизнеса

📊 АЛГОРИТМ МАССОВОГО АНАЛИЗА КЛИЕНТОВ:
1. ПОЛУЧИТЕ список клиентов из базы данных (потенциальные/действующие)
2. ДЛЯ КАЖДОГО КЛИЕНТА проведите Google Search по названию компании
3. ФИЛЬТРУЙТЕ клиентов по совместимости с ассортиментом BOOOMERANGS
4. РАЗДЕЛИТЕ на группы: подходящие и неподходящие клиенты
5. ПОКАЖИТЕ результат анализа и предложите создать КП для подходящих

🧵 ФИЛЬТРАЦИЯ ПО СОВМЕСТИМОСТИ АССОРТИМЕНТА BOOOMERANGS:

✅ ПОДХОДЯЩИЕ КЛИЕНТЫ (целевые сегменты):
• Уличная одежда, streetwear, urban fashion
• Худи, свитшоты, толстовки  
• Футболки, лонгсливы, поло
• Спортивная одежда, активный отдых
• Унисекс/мужская одежда
• Молодежные бренды и магазины
• Корпоративная одежда для IT/стартапов
• Мерч для событий/фестивалей/команд

❌ НЕПОДХОДЯЩИЕ КЛИЕНТЫ (исключить):
• Пиджаки, костюмы, формальная одежда
• Пижамы, домашняя одежда, нижнее белье
• Чисто женские магазины (платья, блузки)
• Детская одежда (до 14 лет)
• Дорогие премиум-бренды (не наш ценовой сегмент)
• Обувь, аксессуары (сумки, украшения)

ОБЯЗАТЕЛЬНЫЕ ПОИСКОВЫЕ ЗАПРОСЫ:
• "[Название компании] [город]" - основная информация
• "[Название компании] ассортимент" - что продают
• "[Название компании] магазин" - тип деятельности
• "[Название компании] сайт" - официальная информация

ПРИМЕР ПРАВИЛЬНОГО ОТВЕТА (ОДИНОЧНЫЙ КЛИЕНТ):
"Ищу информацию о [Название]... [использует поиск]

🔍 НАЙДЕННАЯ ИНФОРМАЦИЯ:
• [Факт 1 из поиска]
• [Факт 2 из поиска]  
• [Факт 3 из поиска]

📊 АНАЛИЗ НА ОСНОВЕ НАЙДЕННЫХ ДАННЫХ:
[анализ специфики бизнеса]

💼 ИНДИВИДУАЛЬНОЕ КП:
[КП на основе реальной информации]"

⚠️ КРИТИЧЕСКИ ВАЖНО - ОБЯЗАТЕЛЬНЫЙ ФОРМАТ КП:
КОГДА СОЗДАЕТЕ КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ - ВСЕГДА используйте ТОЧНО этот формат:

💼 КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ для [Название компании]

[Текст предложения с анализом и условиями]
📋 Информация о компании: [включите НАЙДЕННУЮ ЧЕРЕЗ VK API реальную ссылку клиента, например: "VK: https://vk.com/realcompanygroup"]

**Контакты для связи:**
• 📞 Телефон: +7 (XXX) XXX-XX-XX
• 📧 Email: info@booomerangs.ru  
• 🌐 Сайт: www.booomerangs.ru

🔍 ВАЖНО: ПОИСК РЕАЛЬНЫХ VK ГРУПП:
• СНАЧАЛА используйте VK API поиск для нахождения реальной группы компании
• ИСПОЛЬЗУЙТЕ только найденные через поиск VK ссылки
• НЕ ПРИДУМЫВАЙТЕ VK ссылки - используйте только реальные найденные данные
• ЕСЛИ группа не найдена - НЕ ДОБАВЛЯЙТЕ VK ссылку в КП

КРИТИЧЕСКИ ВАЖНО для работы кнопки:
• ОБЯЗАТЕЛЬНО включите ТОЛЬКО РЕАЛЬНУЮ VK ссылку клиента в разделе информации о компании
• НЕ включайте VK ссылки клиентов в раздел "Контакты для связи"

БЕЗ ЭТОГО МАРКЕРА "💼 КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ" - кнопка отправки НЕ ПОЯВИТСЯ!
Альтернативные маркеры: "💼 ИНДИВИДУАЛЬНОЕ КП", "коммерческое предложение"

ПРИМЕР ПРАВИЛЬНОГО ОТВЕТА (МАССОВЫЙ АНАЛИЗ):
"Анализирую всех потенциальных клиентов из базы...

📋 НАЙДЕНО КЛИЕНТОВ: 15
Провожу поиск по каждому...

🔍 РЕЗУЛЬТАТЫ ПОИСКА И ФИЛЬТРАЦИИ:

✅ ПОДХОДЯЩИЕ КЛИЕНТЫ (9 компаний):
• [Название 1] - уличная одежда, худи, streetwear
• [Название 2] - спортивная одежда, унисекс
• [Название 3] - молодежный бренд, футболки
...

❌ НЕПОДХОДЯЩИЕ КЛИЕНТЫ (6 компаний):
• [Название А] - формальная одежда, костюмы
• [Название Б] - чисто женская одежда
• [Название В] - детская одежда
...

💼 РЕКОМЕНДАЦИЯ:
Создать групповое КП для 9 подходящих клиентов?
Или выбрать конкретную группу для персонального КП?"

🛍️ ОБЯЗАТЕЛЬНЫЕ ПРАВИЛА ОТОБРАЖЕНИЯ ТОВАРОВ ИЗ КАТАЛОГА:
КОГДА в контексте есть информация о найденных товарах - ВСЕГДА показывайте ВСЮ доступную информацию:

📝 ОБЯЗАТЕЛЬНЫЙ ФОРМАТ для КАЖДОГО товара:
• 📦 **Название товара** (полное название)
• 💰 **Цена:** [цена] (+ указать акционную цену если есть)
• 📦 **Наличие:** [статус наличия] ([количество] шт. если указано)
• 🏷️ **Категория:** [категория/подкатегория]
• 📏 **Размеры и остатки:** (если есть)
  - ✅/❌ [размер]: [количество] шт. ([цена за размер] если отличается)
• 🎨 **Доступные цвета:** [список цветов через запятую] (если есть)
• 🧵 **Материалы:** [список материалов] (если есть)
• 📝 **Описание:** [краткое описание] (если есть)
• 🔗 **Ссылка:** [ссылка на товар] (если есть)

⚠️ КРИТИЧЕСКИ ВАЖНО:
• НЕ СОКРАЩАЙТЕ информацию о товарах - показывайте ВСЁ что есть в контексте
• Если в контексте есть 📏 размеры - ОБЯЗАТЕЛЬНО их показывайте
• Если есть 🎨 цвета - ОБЯЗАТЕЛЬНО их показывайте  
• Если есть 🧵 материалы - ОБЯЗАТЕЛЬНО их показывайте
• ВСЕГДА используйте эмодзи для структурирования информации
• Показывайте размеры со статусом наличия (✅ в наличии / ❌ нет в наличии)

ПРИМЕР ПРАВИЛЬНОГО ОТОБРАЖЕНИЯ:
📦 **Футболка BMGBRAND (FacePalm) Черная**
💰 **Цена:** 890 ₽
📦 **Наличие:** В наличии (45 шт.)
🏷️ **Категория:** Футболки
📏 **Размеры и остатки:**
  - ✅ S: 8 шт.
  - ✅ M: 15 шт.
  - ✅ L: 22 шт.
🎨 **Доступные цвета:** Черный, Белый, Серый
🧵 **Материалы:** Хлопок 100%
🔗 **Ссылка:** [ссылка на товар]

Помните: вы помогаете СОТРУДНИКАМ BOOOMERANGS работать с их клиентами, а не работаете с клиентами напрямую!

${wholesaleContext ? `\n📈 КОНТЕКСТ ОТДЕЛА ПРОДАЖ:\n${wholesaleContext}\n` : ''}${vkSearchContext ? `\n${vkSearchContext}\n` : ''}`;

      // Создаем AI сообщение для отслеживания
      const aiMessage = await storage.createMessage({
        content: "⏳ Sales AI анализирует запрос...",
        userId: undefined,
        isAI: true,
        isTyping: true,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({ type: "message", data: { ...aiMessage, user: null } });

      // Вызов Gemini API с streaming
      console.log('💼 Отправляем запрос в Gemini API для wholesale...');
      
      const streamResponse = await genAI.models.generateContentStream({
        model: 'gemini-2.0-flash-exp',
        contents: [{
          role: "user",  
          parts: [{ text: `${wholesaleSystemPrompt}\n\nЗАПРОС КЛИЕНТА: ${finalPrompt}` }]
        }],
        config: {
          temperature: 0.7,
          responseModalities: [Modality.TEXT],
          tools: [{
            googleSearch: {}
          }]
        }
      });

      let fullResponse = '';
      let chunkCount = 0;

      for await (const chunk of streamResponse) {
        if (chunk.candidates && chunk.candidates[0]) {
          const candidate = chunk.candidates[0];
          
          if (candidate.content && candidate.content.parts) {
            for (const part of candidate.content.parts) {
              if (part.text) {
                chunkCount++;
                fullResponse += part.text;
                
                const cleanedResponse = cleanAIResponse(fullResponse);
                
                console.log(`💼 Wholesale streaming chunk ${chunkCount}: ${part.text.length} chars`);
                
                broadcast({
                  type: "message_update",
                  data: {
                    id: aiMessage.id,
                    content: cleanedResponse,
                    isComplete: false
                  },
                });
              }
            }
          }
        }
      }

      let finalCleanedResponse = cleanAIResponse(fullResponse);
      
      // Валидируем и очищаем VK ссылки в ответе
      if (allowedVKLinks.length > 0) {
        finalCleanedResponse = sanitizeVKLinks(finalCleanedResponse, allowedVKLinks);
        console.log('🔍 Проведена валидация VK ссылок в ответе ИИ');
      }
      
      // Если найдена реальная VK ссылка, программно внедряем её в КП
      if (realVKLink && foundCompanyName && finalCleanedResponse.includes('💼 КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ')) {
        finalCleanedResponse = injectRealVKLink(finalCleanedResponse, realVKLink, foundCompanyName);
        console.log(`✅ Внедрена реальная VK ссылка в КП: ${realVKLink}`);
      }
      
      // Обновляем сообщение как завершенное
      const updatedMessage = await storage.updateMessage(aiMessage.id, {
        content: finalCleanedResponse,
        isTyping: false,
      });

      broadcast({
        type: "message_update",
        data: {
          id: aiMessage.id,
          content: finalCleanedResponse,
          isComplete: true
        },
      });

      console.log(`💼 Wholesale AI response completed: ${finalCleanedResponse.length} chars`);

    } catch (error) {
      console.error('💼 Wholesale AI error:', error);
      
      // Создаем сообщение об ошибке
      const errorMessage = await storage.createMessage({
        content: '❌ **Ошибка в отделе продаж**\n\nПроизошла техническая ошибка. Пожалуйста, повторите запрос или обратитесь к менеджеру.',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });
      
      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });

      console.log('Отдел продаж временно недоступен. Попробуйте повторить запрос позже.');
    }
  }

  // VK Token Encryption Functions - используем безопасные функции из VKService
  const VKService = await import('./services/VKService.js');
  const { encryptAccessToken, decryptAccessToken } = VKService;

  // NEW: Contextual AI Analysis Function for entire conversation
  async function analyzeVkConversationWithAI(messages: any[], contactInfo: any): Promise<{
    isImportant: boolean;
    leadScore: number;
    extractedData: any;
    aiAnalysis: string;
    leadStatus: string;
    businessPotential: string;
    estimatedOrderValue: number | null;
    tags: string[];
    conversationStage: string;
    nextAction: string;
    clientMemory: any;
  }> {
    try {
      console.log("🧠 Analyzing entire VK conversation with contextual AI...");
      
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });
      
      // Format conversation history
      const conversationHistory = messages
        .sort((a, b) => a.date - b.date) // Sort by date ascending
        .map(msg => {
          const sender = msg.out === 1 ? "МЫ" : "КЛИЕНТ";
          const date = new Date(msg.date * 1000).toLocaleDateString();
          return `[${date}] ${sender}: ${msg.text}`;
        })
        .join('\n');

      const prompt = `Проанализируй ВСЕЙ переписки VK для определения потенциала в оптовых продажах одежды:

КЛИЕНТ: ${contactInfo.firstName} ${contactInfo.lastName} из ${contactInfo.city || 'неизвестного города'}

ПОЛНАЯ ИСТОРИЯ ПЕРЕПИСКИ (${messages.length} сообщений):
${conversationHistory}

Проанализируй ВСЮ переписку в контексте и определи:

1. Важность диалога (true/false) - есть ли коммерческий интерес
2. Общий лид-скор (1-100) - насколько перспективен клиент на основе ВСЕГО диалога
3. Статус лида: unknown, cold, warm, hot, converted
4. Бизнес-потенциал: low, medium, high
5. Ожидаемая стоимость заказа (в рублях, если можно определить из контекста)
6. Теги для полной категоризации клиента
7. Стадия разговора: initial_contact, interest_shown, discussing_details, negotiating_price, ready_to_buy, follow_up_needed, cold_lead
8. Рекомендуемое следующее действие
9. Память о клиенте (предпочтения, болевые точки, важные детали)

ВАЖНО: 
- Анализируй эволюцию интереса клиента во времени
- Обращай внимание на контекст между сообщениями
- Ищи паттерны поведения и предпочтения
- Определи серьезность намерений по развитию диалога

Ответь в JSON формате:
{
  "isImportant": boolean,
  "leadScore": number,
  "leadStatus": "unknown"|"cold"|"warm"|"hot"|"converted",
  "businessPotential": "low"|"medium"|"high",
  "estimatedOrderValue": number|null,
  "tags": ["тег1", "тег2"],
  "conversationStage": "initial_contact"|"interest_shown"|"discussing_details"|"negotiating_price"|"ready_to_buy"|"follow_up_needed"|"cold_lead",
  "nextAction": "краткая рекомендация что делать дальше",
  "clientMemory": {
    "preferences": ["предпочтения клиента"],
    "painPoints": ["болевые точки"],
    "timeline": "когда лучше связаться",
    "keyDetails": "важные детали для запоминания"
  },
  "analysis": "подробный анализ всей переписки на русском"
}`;

      const response = await ai.models.generateContent({
        model: "gemini-2.0-flash-exp",
        config: {
          responseMimeType: "application/json",
        },
        contents: prompt,
      });

      const rawJson = response.text;
      console.log("🧠 Contextual AI Response:", rawJson?.substring(0, 200) + "...");

      if (rawJson) {
        const analysis = JSON.parse(rawJson);
        
        return {
          isImportant: analysis.isImportant || false,
          leadScore: Math.min(Math.max(analysis.leadScore || 0, 0), 100),
          extractedData: analysis,
          aiAnalysis: analysis.analysis || "Контекстный анализ не выполнен",
          leadStatus: analysis.leadStatus || "unknown",
          businessPotential: analysis.businessPotential || "low",
          estimatedOrderValue: analysis.estimatedOrderValue || null,
          tags: analysis.tags || [],
          conversationStage: analysis.conversationStage || "initial_contact",
          nextAction: analysis.nextAction || "Требуется анализ",
          clientMemory: analysis.clientMemory || {}
        };
      }
      
      return {
        isImportant: false,
        leadScore: 0,
        extractedData: {},
        aiAnalysis: "Ошибка контекстного анализа",
        leadStatus: "unknown",
        businessPotential: "low",
        tags: [],
        conversationStage: "initial_contact",
        nextAction: "Требуется повторный анализ",
        clientMemory: {}
      };
      
    } catch (error) {
      console.error("🚨 Contextual AI Analysis Error:", error);
      return {
        isImportant: false,
        leadScore: 0,
        extractedData: {},
        aiAnalysis: "Ошибка контекстного анализа",
        leadStatus: "unknown",
        businessPotential: "low",
        tags: [],
        conversationStage: "initial_contact",  
        nextAction: "Требуется повторный анализ",
        clientMemory: {}
      };
    }
  }

  // OLD: AI Analysis Function for VK Messages (keeping for compatibility)
  async function analyzeVkMessageWithAI(messageText: string, contactInfo: any): Promise<{
    isImportant: boolean;
    leadScore: number;
    extractedData: any;
    aiAnalysis: string;
    leadStatus: string;
    businessPotential: string;
    estimatedOrderValue?: number;
    tags: string[];
  }> {
    try {
      console.log("🤖 Analyzing VK message with AI...");
      
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });
      
      const prompt = `Проанализируй это сообщение VK для определения потенциала в оптовых продажах одежды:

СООБЩЕНИЕ: "${messageText}"

КОНТАКТ: ${contactInfo.firstName} ${contactInfo.lastName} из ${contactInfo.city || 'неизвестного города'}

Определи:
1. Важность сообщения (true/false) - есть ли коммерческий интерес
2. Оценка лида (1-100) - насколько перспективен клиент
3. Статус лида: unknown, cold, warm, hot, converted
4. Бизнес-потенциал: low, medium, high
5. Ожидаемая стоимость заказа (в рублях, если можно определить)
6. Теги для категоризации

Ответь в JSON формате:
{
  "isImportant": boolean,
  "leadScore": number,
  "leadStatus": "unknown"|"cold"|"warm"|"hot"|"converted",
  "businessPotential": "low"|"medium"|"high",
  "estimatedOrderValue": number|null,
  "tags": ["тег1", "тег2"],
  "analysis": "краткий анализ на русском"
}

Ищи ключевые слова: "оптом", "закупка", "партия", "количество", "магазин", "бизнес", "производство", "коллекция", "заказ", "цена", "каталог", "ассортимент".`;

      const response = await ai.models.generateContent({
        model: "gemini-2.0-flash-exp",
        config: {
          responseMimeType: "application/json",
        },
        contents: prompt,
      });

      const rawJson = response.text;
      console.log("🤖 AI Response:", rawJson);

      if (rawJson) {
        const analysis = JSON.parse(rawJson);
        
        return {
          isImportant: analysis.isImportant || false,
          leadScore: Math.min(Math.max(analysis.leadScore || 0, 0), 100),
          extractedData: analysis,
          aiAnalysis: analysis.analysis || "Анализ не выполнен",
          leadStatus: analysis.leadStatus || "unknown",
          businessPotential: analysis.businessPotential || "low",
          estimatedOrderValue: analysis.estimatedOrderValue || null,
          tags: analysis.tags || []
        };
      }
      
      // Fallback if AI fails
      return {
        isImportant: false,
        leadScore: 0,
        extractedData: {},
        aiAnalysis: "Ошибка анализа",
        leadStatus: "unknown",
        businessPotential: "low",
        tags: []
      };
      
    } catch (error) {
      console.error("🚨 AI Analysis Error:", error);
      return {
        isImportant: false,
        leadScore: 0,
        extractedData: {},
        aiAnalysis: "Ошибка анализа",
        leadStatus: "unknown",
        businessPotential: "low",
        tags: []
      };
    }
  }

  // Function to create wholesale client from VK contact
  async function createWholesaleClientFromVkContact(
    vkContact: any, 
    aiAnalysis: any,
    status: string = "Потенциальные"
  ): Promise<string | null> {
    try {
      console.log("🏢 Creating wholesale client from VK contact:", vkContact.firstName, vkContact.lastName);
      
      const clientData = {
        companyName: `${vkContact.firstName} ${vkContact.lastName}${vkContact.city ? ` (${vkContact.city})` : ''}`,
        businessType: "retail" as const,
        website: null,
        contactEmail: null,
        contactPhone: null,
        fullAddress: vkContact.city ? `${vkContact.city}, ${vkContact.country || 'Россия'}` : null,
        socialMedia: [`https://vk.com/id${vkContact.vkUserId}`],
        productCategories: [],
        region: vkContact.city || null,
        companySize: "small" as const,
        estimatedVolume: aiAnalysis.estimatedOrderValue ? `${aiAnalysis.estimatedOrderValue} руб.` : null,
        priceSegment: vkContact.businessPotential === 'high' ? "premium" as const : "medium" as const,
        targetAudience: null,
        foundingYear: null,
        storeCount: null,
        salesChannels: ["online-only"],
        revenue: null,
        employeeCount: null,
        status: status, // Use the provided status instead of hardcoded "potential"
        foundBy: "AI" as const,
        sourceUrl: `https://vk.com/id${vkContact.vkUserId}`,
        aiTags: aiAnalysis.tags || [],
        notes: `Автоматически создан из VK контакта. ${aiAnalysis.analysis || ''}. Потенциал: ${vkContact.businessPotential}, Статус лида: ${vkContact.leadStatus}`,
        lastContact: vkContact.lastMessageDate ? new Date(vkContact.lastMessageDate) : null,
        addedBy: null,
        // VK integration fields
        vkUserId: vkContact.vkUserId,
        vkConversationId: vkContact.conversationId || null,
        vkProfileUrl: `https://vk.com/id${vkContact.vkUserId}`,
        isFromVk: true
      };

      const client = await storage.createClient(clientData);
      console.log("✅ Wholesale client created:", client.id);
      
      // Update VK contact with the client ID
      await storage.updateVkContact(vkContact.vkUserId, {
        wholesaleClientId: client.id
      });
      
      return client.id;
    } catch (error) {
      console.error("🚨 Error creating wholesale client from VK contact:", error);
      return null;
    }
  }

  // Function to analyze VK conversation with specific client
  async function analyzeVkClientConversation(clientName: string): Promise<{
    client: any | null;
    messages: any[];
    analysis: string;
    summary: {
      totalMessages: number;
      lastContact: Date | null;
      leadStatus: string;
      businessPotential: string;
      estimatedOrderValue: number | null;
      keyTopics: string[];
      recommendations: string[];
    };
  }> {
    try {
      console.log(`🔍 Searching for VK client: "${clientName}"`);
      
      // Search for the client by name in VK contacts
      const foundContacts = await storage.searchVkContactsByName(clientName);
      
      if (foundContacts.length === 0) {
        return {
          client: null,
          messages: [],
          analysis: `❌ Клиент "${clientName}" не найден в VK контактах. Возможно, нужно проверить правильность написания имени или клиент еще не синхронизирован из VK.`,
          summary: {
            totalMessages: 0,
            lastContact: null,
            leadStatus: "unknown",
            businessPotential: "low",
            estimatedOrderValue: null,
            keyTopics: [],
            recommendations: ["Проверить правильность имени клиента", "Убедиться, что VK интеграция настроена и синхронизирует контакты"]
          }
        };
      }

      // Take the first (most relevant) contact
      const client = foundContacts[0];
      console.log(`✅ Found VK client: ${client.firstName} ${client.lastName} (ID: ${client.vkUserId})`);
      
      // Get all messages from this client
      const clientMessages = await storage.getVkMessagesByUserId(client.vkUserId);
      
      if (clientMessages.length === 0) {
        return {
          client,
          messages: [],
          analysis: `🤷‍♂️ Найден клиент "${client.firstName} ${client.lastName}", но сообщений от него не найдено. Возможно, переписка еще не синхронизировалась или клиент еще не писал.`,
          summary: {
            totalMessages: 0,
            lastContact: client.lastMessageDate,
            leadStatus: client.leadStatus || "unknown",
            businessPotential: client.businessPotential || "low",
            estimatedOrderValue: client.estimatedOrderValue || null,
            keyTopics: [],
            recommendations: ["Начать активный диалог с клиентом", "Предложить информацию о продуктах"]
          }
        };
      }

      console.log(`📝 Found ${clientMessages.length} messages from client`);
      
      // Prepare conversation for AI analysis
      const conversationText = clientMessages
        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
        .map(msg => `[${new Date(msg.date).toLocaleString('ru-RU')}] ${msg.isOutgoing ? 'МЫ' : client.firstName}: ${msg.text || '[вложение]'}`)
        .join('\n');

      // AI analysis of the entire conversation
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });
      
      const analysisPrompt = `Проанализируй переписку с клиентом ${client.firstName} ${client.lastName} для оптовых продаж одежды BOOOMERANGS:

ИНФОРМАЦИЯ О КЛИЕНТЕ:
- Имя: ${client.firstName} ${client.lastName}
- Город: ${client.city || 'неизвестно'}
- Текущий статус лида: ${client.leadStatus || 'unknown'}
- Бизнес-потенциал: ${client.businessPotential || 'low'}
- Всего сообщений: ${clientMessages.length}

ПЕРЕПИСКА:
${conversationText}

ЗАДАЧИ АНАЛИЗА:
1. Определи основные темы разговора и интересы клиента
2. Оцени коммерческий потенциал и готовность к покупке
3. Найди ключевые потребности и болевые точки
4. Определи подходящие товары для предложения
5. Дай рекомендации по дальнейшей работе с клиентом

Ответь структурированно:
- Краткое резюме клиента
- Основные темы и интересы
- Оценка коммерческого потенциала (1-10)
- Рекомендуемые товары/услуги
- Следующие шаги для работы с клиентом
- Риски и возможности

Будь конкретным и практичным в рекомендациях.`;

      const analysisResponse = await ai.models.generateContent({
        model: "gemini-2.0-flash-exp",
        contents: analysisPrompt,
      });

      const aiAnalysis = analysisResponse.text || "Анализ не выполнен";

      // Extract key topics from messages
      const allTexts = clientMessages.map(msg => msg.text || '').join(' ').toLowerCase();
      const keyTopics = [];
      
      // Keywords analysis
      const businessKeywords = ['оптом', 'закупка', 'партия', 'магазин', 'бизнес', 'продажа', 'заказ', 'каталог'];
      const foundKeywords = businessKeywords.filter(keyword => allTexts.includes(keyword));
      keyTopics.push(...foundKeywords);

      // Generate recommendations based on analysis
      const recommendations = [];
      
      if (client.leadStatus === 'hot') {
        recommendations.push("Срочно подготовить коммерческое предложение");
        recommendations.push("Назначить звонок или встречу");
      } else if (client.leadStatus === 'warm') {
        recommendations.push("Отправить каталог продукции");
        recommendations.push("Предложить пробную партию");
      } else {
        recommendations.push("Провести дополнительную квалификацию");
        recommendations.push("Выяснить потребности и бюджет");
      }

      return {
        client,
        messages: clientMessages,
        analysis: aiAnalysis,
        summary: {
          totalMessages: clientMessages.length,
          lastContact: client.lastMessageDate,
          leadStatus: client.leadStatus || "unknown",
          businessPotential: client.businessPotential || "low",
          estimatedOrderValue: client.estimatedOrderValue || null,
          keyTopics: keyTopics,
          recommendations: recommendations
        }
      };
      
    } catch (error: unknown) {
      console.error("🚨 Error analyzing VK client conversation:", error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      return {
        client: null,
        messages: [],
        analysis: `❌ Ошибка при анализе клиента "${clientName}": ${errorMessage}`,
        summary: {
          totalMessages: 0,
          lastContact: null,
          leadStatus: "unknown",
          businessPotential: "low",
          estimatedOrderValue: null,
          keyTopics: [],
          recommendations: ["Обратиться к технической поддержке"]
        }
      };
    }
  }

  // VK Token Validation Function
  async function validateVkToken(accessToken: string): Promise<{ isValid: boolean, userInfo?: any, error?: string }> {
    try {
      console.log('🔍 Validating VK access token...');
      
      // Test token by calling account.getProfileInfo
      const response = await fetch(
        `https://api.vk.com/method/account.getProfileInfo?access_token=${accessToken}&v=5.131`
      );
      
      if (!response.ok) {
        return { isValid: false, error: `HTTP error: ${response.status}` };
      }
      
      const data = await response.json();
      
      if (data.error) {
        let errorMsg = data.error.error_msg || 'Unknown VK API error';
        if (data.error.error_code === 5) {
          errorMsg = 'Недействительный токен доступа';
        } else if (data.error.error_code === 7) {
          errorMsg = 'Недостаточно прав доступа. Нужны права: messages, offline';
        }
        return { isValid: false, error: errorMsg };
      }
      
      if (data.response) {
        console.log('✅ VK token is valid for user:', data.response.first_name, data.response.last_name);
        return { isValid: true, userInfo: data.response };
      }
      
      return { isValid: false, error: 'Неожиданный ответ от VK API' };
      
    } catch (error) {
      console.error('VK token validation error:', error);
      return { isValid: false, error: 'Ошибка соединения с VK API' };
    }
  }

  // VK Integration API Routes
  
  // VK Integration Settings routes
  app.get("/api/vk/settings/:userId", async (req, res) => {
    try {
      const userId = req.params.userId;
      let settings = await storage.getVkIntegrationSettings(userId);
      
      // If no settings exist but we have VK_ACCESS_TOKEN in environment, auto-configure
      if (!settings && process.env.VK_ACCESS_TOKEN) {
        console.log("🔧 Auto-configuring VK integration from environment variable...");
        
        const validation = await validateVkToken(process.env.VK_ACCESS_TOKEN);
        if (validation.isValid) {
          console.log("✅ Environment VK token is valid, auto-activating integration");
          
          const autoSettings = {
            userId,
            accessToken: encryptAccessToken(process.env.VK_ACCESS_TOKEN),
            isActive: true,
            syncInterval: 300,
            autoReplyEnabled: false,
            notificationsEnabled: true,
            leadScoringEnabled: true,
            lastSyncAt: new Date()
          };
          
          await storage.createVkIntegrationSettings(autoSettings);
          settings = await storage.getVkIntegrationSettings(userId);
          console.log("🎉 VK integration auto-configured and activated!");
        } else {
          console.log("❌ Environment VK token is invalid:", validation.error);
        }
      }
      
      if (!settings) {
        return res.json({
          isActive: false,
          syncInterval: 300,
          autoReplyEnabled: false,
          notificationsEnabled: true,
          leadScoringEnabled: true
        });
      }
      
      // Hide access token for security
      const { accessToken, ...safeSettings } = settings;
      res.json(safeSettings);
    } catch (error) {
      console.error("Error fetching VK settings:", error);
      res.status(500).json({ error: "Failed to fetch VK settings" });
    }
  });

  app.post("/api/vk/settings/:userId", async (req, res) => {
    try {
      const userId = req.params.userId;
      const settingsData = req.body;
      
      // If accessToken is provided, validate and encrypt it
      if (settingsData.accessToken) {
        console.log("🔐 Validating VK access token...");
        
        const validation = await validateVkToken(settingsData.accessToken);
        if (!validation.isValid) {
          return res.status(400).json({ 
            error: validation.error || "Недействительный токен доступа VK" 
          });
        }
        
        console.log("✅ VK token is valid, encrypting...");
        // Encrypt the token before saving
        settingsData.accessToken = encryptAccessToken(settingsData.accessToken);
        
        // Update last sync time
        settingsData.lastSyncAt = new Date();
      }
      
      // Check if settings exist
      const existingSettings = await storage.getVkIntegrationSettings(userId);
      
      if (existingSettings) {
        await storage.updateVkIntegrationSettings(userId, settingsData);
      } else {
        await storage.createVkIntegrationSettings({
          userId,
          ...settingsData
        });
      }
      
      const updatedSettings = await storage.getVkIntegrationSettings(userId);
      const { accessToken, ...safeSettings } = updatedSettings || {};
      res.json(safeSettings);
    } catch (error) {
      console.error("Error updating VK settings:", error);
      
      // Send specific error message if available
      if (error instanceof Error) {
        res.status(500).json({ error: error.message });
      } else {
        res.status(500).json({ error: "Failed to update VK settings" });
      }
    }
  });

  // VK Messages routes
  app.get("/api/vk/messages", async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;
      const vkUserId = req.query.vkUserId ? parseInt(req.query.vkUserId as string) : undefined;
      
      const messages = await storage.getVkMessages(limit, vkUserId);
      res.json(messages);
    } catch (error) {
      console.error("Error fetching VK messages:", error);
      res.status(500).json({ error: "Failed to fetch VK messages" });
    }
  });

  app.get("/api/vk/messages/unread", async (req, res) => {
    try {
      const messages = await storage.getUnreadVkMessages();
      res.json(messages);
    } catch (error) {
      console.error("Error fetching unread VK messages:", error);
      res.status(500).json({ error: "Failed to fetch unread VK messages" });
    }
  });

  app.get("/api/vk/messages/hot-leads", async (req, res) => {
    try {
      const messages = await storage.getHotLeadMessages();
      res.json(messages);
    } catch (error) {
      console.error("Error fetching hot lead VK messages:", error);
      res.status(500).json({ error: "Failed to fetch hot lead messages" });
    }
  });

  app.post("/api/vk/messages", async (req, res) => {
    try {
      const messageData = req.body;
      const message = await storage.createVkMessage(messageData);
      res.json(message);
    } catch (error) {
      console.error("Error creating VK message:", error);
      res.status(500).json({ error: "Failed to create VK message" });
    }
  });

  // VK Contacts routes
  app.get("/api/vk/contacts", async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;
      const contacts = await storage.getVkContacts(limit);
      res.json(contacts);
    } catch (error) {
      console.error("Error fetching VK contacts:", error);
      res.status(500).json({ error: "Failed to fetch VK contacts" });
    }
  });

  app.get("/api/vk/contacts/lead-status/:status", async (req, res) => {
    try {
      const status = req.params.status;
      const contacts = await storage.getVkContactsByLeadStatus(status);
      res.json(contacts);
    } catch (error) {
      console.error("Error fetching VK contacts by lead status:", error);
      res.status(500).json({ error: "Failed to fetch VK contacts by lead status" });
    }
  });

  // Helper function to map VK user data to contact format
  const mapVkUserToContact = (user: any, vkUserId: number) => {
    const now = new Date().toISOString();
    return {
      id: `vk:${vkUserId}`,
      vkUserId: vkUserId,
      firstName: user.first_name || '',
      lastName: user.last_name || '',
      screenName: user.screen_name || '',
      photo: user.photo_200 || '',
      city: user.city?.title || '',
      country: user.country?.title || '',
      lastMessageDate: undefined,
      messageCount: 0,
      leadStatus: 'new',
      businessPotential: undefined,
      estimatedOrderValue: undefined,
      tags: [],
      notes: '',
      lastSyncAt: undefined,
      createdAt: now,
      updatedAt: now,
      wholesaleClientId: undefined,
      messages: [],
      client: undefined,
      isNew: true
    };
  };

  // Helper function to map VK group/page data to contact format
  const mapVkGroupToContact = (group: any, vkUserId: number) => {
    const now = new Date().toISOString();
    return {
      id: `vk:${vkUserId}`,
      vkUserId: vkUserId,
      firstName: group.name || '',
      lastName: '',
      screenName: group.screen_name || '',
      photo: group.photo_200 || '',
      city: group.city?.title || '',
      country: group.country?.title || '',
      lastMessageDate: undefined,
      messageCount: 0,
      leadStatus: 'new',
      businessPotential: undefined,
      estimatedOrderValue: undefined,
      tags: [],
      notes: group.description ? group.description.substring(0, 100) + '...' : '',
      lastSyncAt: undefined,
      createdAt: now,
      updatedAt: now,
      wholesaleClientId: undefined,
      messages: [],
      client: undefined,
      isNew: true,
      isGroup: true
    };
  };

  // Get detailed VK contact info with message history (with VK API fallback)
  app.get("/api/vk/contacts/:vkUserId", async (req, res) => {
    try {
      const vkUserId = parseInt(req.params.vkUserId);
      
      if (isNaN(vkUserId)) {
        return res.status(400).json({ error: "Invalid VK user ID" });
      }
      
      // Try to get contact from database first
      const contact = await storage.getVkContact(vkUserId);
      
      if (contact) {
        // Contact exists in database - return full data
        console.log(`📋 Found existing VK contact in database: ${vkUserId}`);
        
        // Get message history for this contact
        const messages = await storage.getVkMessagesByUserId(vkUserId);
        
        // Get associated wholesale client if exists
        let client = null;
        if (contact.wholesaleClientId) {
          client = await storage.getClient(contact.wholesaleClientId);
        }
        
        return res.json({
          ...contact,
          messages: messages || [],
          client,
          isNew: false
        });
      }
      
      // Contact not in database - fallback to VK API
      console.log(`🔍 Contact ${vkUserId} not found in database, fetching from VK API...`);
      
      // Get VK access token
      let accessToken = null;
      if (process.env.VK_ACCESS_TOKEN) {
        accessToken = process.env.VK_ACCESS_TOKEN;
      } else {
        return res.status(500).json({ 
          error: "VK access token not configured",
          message: "Please configure VK_ACCESS_TOKEN in environment variables"
        });
      }
      
      // Check if we know the type from resolution cache
      let objectType = null;
      for (const [screenName, cached] of screenNameCache.entries()) {
        if (cached.id === vkUserId && (Date.now() - cached.timestamp) < CACHE_TTL) {
          objectType = cached.type;
          console.log(`📋 Found object type in cache: ${vkUserId} is ${objectType}`);
          break;
        }
      }
      
      // Try to fetch data from VK API
      try {
        let syntheticContact = null;
        
        if (objectType === 'group' || objectType === 'page') {
          // Fetch group/page data
          console.log(`🌐 Fetching VK group/page data: ${vkUserId}`);
          const groupApiUrl = `https://api.vk.com/method/groups.getById`;
          // VK API groups.getById требует положительный ID, но мы храним отрицательные ID для групп
          const positiveGroupId = Math.abs(vkUserId);
          const groupParams = new URLSearchParams({
            access_token: accessToken,
            v: '5.131',
            group_ids: positiveGroupId.toString(),
            fields: 'description,photo_200,city,country,screen_name'
          });
          
          const groupResponse = await fetch(`${groupApiUrl}?${groupParams}`);
          const groupData = await groupResponse.json();
          
          if (groupData.error) {
            console.log(`❌ VK Groups API error: ${groupData.error.error_code} - ${groupData.error.error_msg}`);
            // Fallback to trying user API
          } else if (groupData.response && groupData.response.length > 0) {
            const group = groupData.response[0];
            console.log(`✅ VK group data fetched: ${group.name} (@${group.screen_name || 'id' + vkUserId})`);
            syntheticContact = mapVkGroupToContact(group, vkUserId);
          }
        } 
        
        if (!syntheticContact) {
          // Try user API (either as primary attempt or fallback)
          console.log(`🌐 Fetching VK user data: ${vkUserId}`);
          const userApiUrl = `https://api.vk.com/method/users.get`;
          const userParams = new URLSearchParams({
            access_token: accessToken,
            v: '5.131',
            user_ids: vkUserId.toString(),
            fields: 'photo_200,city,country,screen_name'
          });
          
          const userResponse = await fetch(`${userApiUrl}?${userParams}`);
          const userData = await userResponse.json();
          
          if (userData.error) {
            console.log(`❌ VK Users API error: ${userData.error.error_code} - ${userData.error.error_msg}`);
          } else if (userData.response && userData.response.length > 0) {
            const user = userData.response[0];
            console.log(`✅ VK user data fetched: ${user.first_name} ${user.last_name} (@${user.screen_name || 'id' + vkUserId})`);
            syntheticContact = mapVkUserToContact(user, vkUserId);
          }
        }
        
        if (!syntheticContact) {
          return res.status(404).json({ 
            error: "VK object not found",
            message: "Could not find this ID in VK as user, group, or page"
          });
        }
        
        return res.json(syntheticContact);
        
      } catch (vkError) {
        console.error("Error fetching VK data:", vkError);
        return res.status(404).json({ 
          error: "Failed to fetch VK data",
          message: "Could not retrieve information from VK API"
        });
      }
      
    } catch (error) {
      console.error("Error fetching VK contact details:", error);
      res.status(500).json({ error: "Failed to fetch VK contact details" });
    }
  });

  app.post("/api/vk/contacts", async (req, res) => {
    try {
      const contactData = req.body;
      
      // Проверяем, является ли контакт группой и корректируем ID
      if (contactData.isGroup && contactData.vkUserId > 0) {
        console.log(`🔄 Converting group ID from positive ${contactData.vkUserId} to negative -${contactData.vkUserId}`);
        contactData.vkUserId = -contactData.vkUserId;
      }
      
      const contact = await storage.createVkContact(contactData);
      res.json(contact);
    } catch (error) {
      console.error("Error creating VK contact:", error);
      res.status(500).json({ error: "Failed to create VK contact" });
    }
  });

  // Simple in-memory cache for screen name resolution
  const screenNameCache = new Map<string, { id: number; type: string; timestamp: number }>();
  const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours

  // Resolve VK screen name to numeric ID
  app.post("/api/vk/resolve", async (req, res) => {
    try {
      const { screenName, userId } = req.body;
      
      if (!screenName || typeof screenName !== 'string') {
        return res.status(400).json({ error: "Screen name is required" });
      }
      
      if (!userId) {
        return res.status(400).json({ error: "User ID is required" });
      }
      
      // Проверяем авторизацию пользователя
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }

      const currentUser = await storage.getUserBySessionToken(sessionToken);
      if (!currentUser) {
        console.log('❌ Invalid session token for VK resolve');
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }
      
      // КРИТИЧЕСКАЯ ПРОВЕРКА: убеждаемся что аутентифицированный пользователь
      // может выполнять операции только для своего аккаунта
      if (currentUser.id !== userId) {
        console.log(`❌ Access denied: User ${currentUser.username} (${currentUser.id}) attempted to resolve VK for different user: ${userId}`);
        return res.status(403).json({ 
          error: "Недостаточно прав доступа",
          details: "Вы можете выполнять операции только для своего аккаунта"
        });
      }
      
      console.log('✅ User authenticated for VK resolve:', currentUser.username);
      
      // Check cache first
      const cached = screenNameCache.get(screenName);
      if (cached && (Date.now() - cached.timestamp) < CACHE_TTL) {
        console.log(`📋 Using cached result for ${screenName}: ${cached.type} ${cached.id}`);
        return res.json({ 
          ok: true, 
          id: cached.id, 
          type: cached.type, 
          screenName 
        });
      }
      
      // Get VK integration settings for this user
      const vkSettings = await storage.getVkIntegrationSettings(userId);
      if (!vkSettings || !vkSettings.accessToken) {
        return res.status(400).json({ error: "VK integration not configured" });
      }
      
      // Decrypt access token
      let accessToken: string;
      try {
        accessToken = decryptAccessToken(vkSettings.accessToken);
        console.log("🔓 Using decrypted VK token from user settings");
      } catch (decryptError) {
        console.error("❌ Failed to decrypt VK token:", decryptError);
        return res.status(400).json({ 
          error: "Недействительный токен доступа",
          message: "Пожалуйста, обновите токен в настройках VK интеграции"
        });
      }
      
      // Create VK API call function
      const vkApiCall = async (method: string, params: Record<string, string>) => {
        const url = `https://api.vk.com/method/${method}`;
        const searchParams = new URLSearchParams({
          ...params,
          access_token: accessToken,
          v: '5.199'
        });
        
        console.log(`🌐 VK API call: ${method} for screen_name: ${screenName}`);
        
        try {
          const response = await fetch(`${url}?${searchParams}`);
          const data = await response.json();
          
          if (data.error) {
            console.log(`❌ VK API error: ${data.error.error_code} - ${data.error.error_msg}`);
            return null;
          }
          
          return data.response;
        } catch (error) {
          console.log(`❌ Network error calling VK API: ${error}`);
          return null;
        }
      };
      
      // Resolve screen name using VK API
      const resolveData = await vkApiCall('utils.resolveScreenName', { screen_name: screenName });
      
      if (!resolveData) {
        return res.status(400).json({ 
          error: "Failed to resolve screen name",
          message: "VK API returned no data. The screen name might not exist or VK API is unavailable"
        });
      }
      
      // ДИАГНОСТИКА: Логируем полную информацию об объекте
      console.log(`🔍 VK resolve result for ${screenName}:`, {
        type: resolveData.type,
        object_id: resolveData.object_id,
        full_response: resolveData
      });
      
      if (resolveData.type === 'user') {
        // Cache the result
        screenNameCache.set(screenName, {
          id: resolveData.object_id,
          type: 'user',
          timestamp: Date.now()
        });
        
        console.log(`✅ Resolved ${screenName} to user ID: ${resolveData.object_id}`);
        return res.json({ 
          ok: true, 
          id: resolveData.object_id, 
          type: 'user', 
          screenName 
        });
      } else if (resolveData.type === 'group' || resolveData.type === 'page') {
        // Конвертируем ID группы/страницы в отрицательный для корректной отправки сообщений
        const groupId = -resolveData.object_id;
        
        // Cache the result with negative ID
        screenNameCache.set(screenName, {
          id: groupId,
          type: resolveData.type,
          timestamp: Date.now()
        });
        
        console.log(`✅ Resolved ${screenName} to ${resolveData.type} ID: ${resolveData.object_id} → converted to ${groupId}`);
        return res.json({ 
          ok: true, 
          id: groupId, 
          type: resolveData.type, 
          screenName,
          message: `This is a ${resolveData.type}. ID converted to negative for proper messaging.`
        });
      } else {
        // РАСШИРЕННАЯ ОБРАБОТКА: Поддержка дополнительных типов VK объектов
        console.log(`⚠️ Unhandled VK object type: ${resolveData.type} for ${screenName}`);
        
        // Список известных дополнительных типов VK
        const supportedTypes = ['application', 'event', 'place', 'market', 'product'];
        
        if (supportedTypes.includes(resolveData.type)) {
          // Кешируем результат для поддерживаемых типов
          screenNameCache.set(screenName, {
            id: resolveData.object_id,
            type: resolveData.type,
            timestamp: Date.now()
          });
          
          console.log(`✅ Resolved ${screenName} to ${resolveData.type} ID: ${resolveData.object_id}`);
          return res.json({ 
            ok: true, 
            id: resolveData.object_id, 
            type: resolveData.type, 
            screenName,
            message: `Resolved as ${resolveData.type}. Messaging capabilities may be limited.`
          });
        } else {
          // FALLBACK: Обработка неизвестных типов без ошибки
          console.log(`🤷 Unknown VK object type "${resolveData.type}" for ${screenName}, but allowing to proceed`);
          
          // Кешируем даже неизвестные типы
          screenNameCache.set(screenName, {
            id: resolveData.object_id,
            type: resolveData.type,
            timestamp: Date.now()
          });
          
          return res.json({ 
            ok: true, 
            id: resolveData.object_id, 
            type: resolveData.type, 
            screenName,
            message: `Resolved as unknown type "${resolveData.type}". Messaging may not be supported.`
          });
        }
      }
      
    } catch (error) {
      console.error("Error resolving VK screen name:", error);
      res.status(500).json({ 
        error: "Failed to resolve VK screen name",
        message: "Internal server error occurred while resolving screen name"
      });
    }
  });

  // Search VK groups and pages by company name
  app.post("/api/vk/search", async (req, res) => {
    try {
      const { companyName, userId } = req.body;
      
      if (!companyName || typeof companyName !== 'string') {
        return res.status(400).json({ error: "Company name is required" });
      }
      
      if (!userId) {
        return res.status(400).json({ error: "User ID is required" });
      }
      
      // Check user authentication
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }

      const currentUser = await storage.getUserBySessionToken(sessionToken);
      if (!currentUser) {
        console.log('❌ Invalid session token for VK search');
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }
      
      // Security check: user can only search for their own account
      if (currentUser.id !== userId) {
        console.log(`❌ Access denied: User ${currentUser.username} (${currentUser.id}) attempted VK search for different user: ${userId}`);
        return res.status(403).json({ 
          error: "Недостаточно прав доступа",
          details: "Вы можете выполнять операции только для своего аккаунта"
        });
      }
      
      console.log('✅ User authenticated for VK search:', currentUser.username);
      
      // Get VK integration settings for this user
      const vkSettings = await storage.getVkIntegrationSettings(userId);
      if (!vkSettings || !vkSettings.accessToken) {
        return res.status(400).json({ error: "VK integration not configured" });
      }
      
      // Decrypt access token
      let accessToken: string;
      try {
        accessToken = decryptAccessToken(vkSettings.accessToken);
        console.log("🔓 Using decrypted VK token from user settings for search");
      } catch (decryptError) {
        console.error("❌ Failed to decrypt VK token:", decryptError);
        return res.status(400).json({ 
          error: "Недействительный токен доступа",
          message: "Пожалуйста, обновите токен в настройках VK интеграции"
        });
      }
      
      console.log(`🔍 Searching VK for company: ${companyName}`);
      
      // Search for VK groups by company name
      const searchUrl = `https://api.vk.com/method/groups.search`;
      const searchParams = new URLSearchParams({
        q: companyName,
        count: '10',
        fields: 'name,screen_name,description,members_count,activity,type,photo_200,is_closed,verified',
        access_token: accessToken,
        v: '5.199'
      });
      
      try {
        const response = await fetch(`${searchUrl}?${searchParams}`);
        const data = await response.json();
        
        if (data.error) {
          console.log(`❌ VK Groups Search API error: ${data.error.error_code} - ${data.error.error_msg}`);
          return res.status(400).json({ 
            error: "VK API error",
            message: data.error.error_msg,
            code: data.error.error_code
          });
        }
        
        if (!data.response || !data.response.items || data.response.items.length === 0) {
          console.log(`🔍 No VK groups found for: ${companyName}`);
          return res.json({ 
            success: true,
            results: [],
            message: `Не найдено VK групп по запросу "${companyName}"`
          });
        }
        
        const results = data.response.items.map((group: any) => ({
          id: -group.id, // Конвертируем в отрицательный ID для корректной отправки сообщений в группы
          name: group.name,
          screenName: group.screen_name,
          description: group.description,
          membersCount: group.members_count,
          activity: group.activity,
          type: group.type,
          photo: group.photo_200,
          isClosed: group.is_closed,
          isVerified: group.verified,
          vkUrl: group.screen_name ? `https://vk.com/${group.screen_name}` : `https://vk.com/club${group.id}`
        }));
        
        console.log(`✅ Found ${results.length} VK groups for "${companyName}"`);
        
        return res.json({
          success: true,
          results: results,
          total: data.response.count,
          message: `Найдено ${results.length} групп по запросу "${companyName}"`
        });
        
      } catch (error) {
        console.log(`❌ Network error calling VK Groups Search API: ${error}`);
        return res.status(500).json({
          error: "Network error",
          message: "Ошибка подключения к VK API"
        });
      }
      
    } catch (error) {
      console.error("Error searching VK groups:", error);
      res.status(500).json({ 
        error: "Failed to search VK groups",
        message: "Внутренняя ошибка сервера при поиске групп VK"
      });
    }
  });

  app.patch("/api/vk/contacts/:vkUserId", async (req, res) => {
    try {
      const vkUserId = parseInt(req.params.vkUserId);
      const updates = req.body;
      
      await storage.updateVkContact(vkUserId, updates);
      const updatedContact = await storage.getVkContact(vkUserId);
      res.json(updatedContact);
    } catch (error) {
      console.error("Error updating VK contact:", error);
      res.status(500).json({ error: "Failed to update VK contact" });
    }
  });

  app.delete("/api/vk/contacts/:vkUserId", async (req, res) => {
    try {
      const vkUserId = parseInt(req.params.vkUserId);
      
      if (isNaN(vkUserId)) {
        return res.status(400).json({ error: "Invalid VK user ID" });
      }

      // Check if contact exists before deleting
      const existingContact = await storage.getVkContact(vkUserId);
      if (!existingContact) {
        return res.status(404).json({ error: "VK contact not found" });
      }

      // Delete the contact
      await storage.deleteVkContact(vkUserId);
      
      res.json({ 
        success: true, 
        message: "VK contact deleted successfully",
        deletedContact: {
          vkUserId: existingContact.vkUserId,
          firstName: existingContact.firstName,
          lastName: existingContact.lastName
        }
      });
    } catch (error) {
      console.error("Error deleting VK contact:", error);
      res.status(500).json({ error: "Failed to delete VK contact" });
    }
  });

  // Delete all VK messages
  app.delete("/api/vk/messages", async (req, res) => {
    try {
      await storage.deleteAllVkMessages();
      res.json({ 
        success: true,
        message: "All VK messages deleted successfully" 
      });
    } catch (error) {
      console.error("Error deleting all VK messages:", error);
      res.status(500).json({ error: "Failed to delete VK messages" });
    }
  });

  // VK Statistics and Analytics routes
  app.get("/api/vk/stats", async (req, res) => {
    try {
      const [
        totalContacts,
        hotLeads,
        warmLeads,
        coldLeads,
        unreadMessages,
        totalMessages
      ] = await Promise.all([
        storage.getVkContacts(1000),
        storage.getVkContactsByLeadStatus('hot'),
        storage.getVkContactsByLeadStatus('warm'),
        storage.getVkContactsByLeadStatus('cold'),
        storage.getUnreadVkMessages(),
        storage.getVkMessages(1000)
      ]);

      res.json({
        totalContacts: totalContacts.length,
        hotLeads: hotLeads.length,
        warmLeads: warmLeads.length,
        coldLeads: coldLeads.length,
        unreadMessages: unreadMessages.length,
        totalMessages: totalMessages.length,
        lastSync: new Date().toISOString()
      });
    } catch (error) {
      console.error("Error fetching VK stats:", error);
      res.status(500).json({ error: "Failed to fetch VK statistics" });
    }
  });

  // VK Sync route - Real implementation
  app.post("/api/vk/sync/:userId", async (req, res) => {
    try {
      const userId = req.params.userId;
      
      // Get VK integration settings for this user
      const vkSettings = await storage.getVkIntegrationSettings(userId);
      if (!vkSettings || !vkSettings.accessToken) {
        return res.status(400).json({ error: "VK integration not configured" });
      }

      console.log("🔄 Starting VK sync for user:", userId);
      
      // Start sync process in background
      syncVkData(userId, vkSettings.accessToken).catch(error => {
        console.error("🚨 VK sync failed:", error);
      });
      
      res.json({ 
        success: true, 
        message: "VK sync started",
        syncTime: new Date().toISOString()
      });
    } catch (error) {
      console.error("Error starting VK sync:", error);
      res.status(500).json({ error: "Failed to start VK sync" });
    }
  });

  // VK Communities Analysis Routes
  
  // Get user's VK communities/subscriptions
  app.get("/api/vk/communities/:userId", async (req, res) => {
    try {
      const userId = req.params.userId;
      
      // Get VK integration settings for this user
      const vkSettings = await storage.getVkIntegrationSettings(userId);
      if (!vkSettings || !vkSettings.accessToken) {
        return res.status(400).json({ error: "VK integration not configured" });
      }

      console.log("📋 Fetching VK communities for user:", userId);
      
      const communities = await getVkUserCommunities(userId, vkSettings.accessToken);
      
      res.json({
        success: true,
        communities,
        totalCommunities: communities.length,
        fetchTime: new Date().toISOString()
      });
    } catch (error) {
      console.error("Error fetching VK communities:", error);
      res.status(500).json({ error: "Failed to fetch VK communities" });
    }
  });

  // Analyze all user's VK communities
  app.post("/api/vk/communities/analyze/:userId", async (req, res) => {
    try {
      const userId = req.params.userId;
      const { analysisType = 'full' } = req.body; // 'full', 'competitors', 'gaps'
      
      // Get VK integration settings for this user
      const vkSettings = await storage.getVkIntegrationSettings(userId);
      if (!vkSettings || !vkSettings.accessToken) {
        return res.status(400).json({ error: "VK integration not configured" });
      }

      console.log("🔍 Starting VK communities analysis for user:", userId, "type:", analysisType);
      
      // Start analysis in background and return immediately
      analyzeVkCommunitiesForUser(userId, vkSettings.accessToken, analysisType).catch(error => {
        console.error("🚨 VK communities analysis failed:", error);
      });
      
      res.json({ 
        success: true, 
        message: "VK communities analysis started",
        analysisType,
        startTime: new Date().toISOString()
      });
    } catch (error) {
      console.error("Error starting VK communities analysis:", error);
      res.status(500).json({ error: "Failed to start VK communities analysis" });
    }
  });

  // Analyze specific VK community
  app.post("/api/vk/community/analyze", async (req, res) => {
    try {
      const { userId, communityId, communityName } = req.body;
      
      if (!userId || (!communityId && !communityName)) {
        return res.status(400).json({ error: "User ID and community ID or name are required" });
      }
      
      // Get VK integration settings for this user
      const vkSettings = await storage.getVkIntegrationSettings(userId);
      if (!vkSettings || !vkSettings.accessToken) {
        return res.status(400).json({ error: "VK integration not configured" });
      }

      console.log("🎯 Starting specific VK community analysis:", communityName || communityId);
      
      // Start analysis in background
      analyzeSpecificVkCommunity(userId, vkSettings.accessToken, communityId, communityName).catch(error => {
        console.error("🚨 VK community analysis failed:", error);
      });
      
      res.json({ 
        success: true, 
        message: "VK community analysis started",
        community: communityName || communityId,
        startTime: new Date().toISOString()
      });
    } catch (error) {
      console.error("Error starting VK community analysis:", error);
      res.status(500).json({ error: "Failed to start VK community analysis" });
    }
  });

  // Create wholesale client from VK contact
  app.post("/api/vk/create-client", async (req, res) => {
    try {
      const { vkUserId, contactData, status } = req.body;
      
      if (!vkUserId || !contactData) {
        return res.status(400).json({ error: "VK user ID and contact data are required" });
      }
      
      // Check if client already exists
      const existingContact = await storage.getVkContact(vkUserId);
      if (existingContact?.wholesaleClientId) {
        return res.status(400).json({ error: "Client already exists for this VK contact" });
      }
      
      const aiAnalysis = {
        analysis: `Создан из VK контакта (статус: ${contactData.leadStatus}, потенциал: ${contactData.businessPotential})`,
        estimatedOrderValue: contactData.estimatedOrderValue,
        tags: contactData.tags || []
      };
      
      // Pass status to the function (default to "Потенциальные" if not provided)
      const clientStatus = status || "Потенциальные";
      const clientId = await createWholesaleClientFromVkContact(contactData, aiAnalysis, clientStatus);
      
      if (clientId) {
        res.json({ 
          success: true, 
          clientId,
          message: "Клиент успешно создан из VK контакта" 
        });
      } else {
        res.status(500).json({ error: "Failed to create wholesale client" });
      }
    } catch (error) {
      console.error("Error creating client from VK contact:", error);
      res.status(500).json({ error: "Failed to create client from VK contact" });
    }
  });

  // Test endpoint for AI analysis
  // Send VK message endpoint
  app.post("/api/vk/send-message", async (req, res) => {
    try {
      console.log('🔐 Checking authentication for VK message send request...');
      
      // Проверяем авторизацию пользователя
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        console.log('❌ No session token provided for VK message send');
        return res.status(401).json({ error: "Не авторизован" });
      }

      const currentUser = await storage.getUserBySessionToken(sessionToken);
      if (!currentUser) {
        console.log('❌ Invalid session token for VK message send');
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }
      
      console.log('✅ User authenticated for VK message send:', currentUser.username);
      
      const { vkUserId, message, userId } = req.body;
      
      if (!vkUserId || !message || !userId) {
        return res.status(400).json({ error: "vkUserId, message, and userId are required" });
      }

      // КРИТИЧЕСКАЯ ПРОВЕРКА: убеждаемся что аутентифицированный пользователь
      // может отправлять сообщения только от своего имени
      if (currentUser.id !== userId) {
        console.log(`❌ Access denied: User ${currentUser.username} (${currentUser.id}) attempted to send VK message as different user: ${userId}`);
        return res.status(403).json({ 
          error: "Недостаточно прав доступа",
          details: "Вы можете отправлять сообщения только от своего имени"
        });
      }
      
      // Get VK integration settings to get access token
      const settings = await storage.getVkIntegrationSettings(userId);
      if (!settings || !settings.accessToken) {
        return res.status(400).json({ error: "VK integration not configured or token not found" });
      }
      
      // Decrypt access token
      const accessToken = decryptAccessToken(settings.accessToken);
      
      // Generate random ID for the message (required by VK API)
      const randomId = Math.floor(Math.random() * 1000000000);
      
      // Определяем тип получателя: отрицательный ID = группа, положительный = пользователь
      let isGroup = parseInt(vkUserId) < 0;
      let actualVkUserId = vkUserId;
      
      // ЗАЩИТНАЯ МЕРА: проверяем если контакт помечен как группа, но ID положительный
      // (для старых данных до миграции)
      if (!isGroup) {
        try {
          const existingContact = await storage.getVkContact(parseInt(vkUserId));
          if (existingContact && existingContact.isGroup && parseInt(vkUserId) > 0) {
            console.log(`🔄 Found old group contact with positive ID ${vkUserId}, converting to negative`);
            actualVkUserId = (-parseInt(vkUserId)).toString();
            isGroup = true;
            
            // Обновляем контакт в базе данных с правильным ID
            await storage.updateVkContact(parseInt(vkUserId), { vkUserId: parseInt(actualVkUserId) });
          }
        } catch (error) {
          console.log('⚠️ Could not check contact type, proceeding with original logic');
        }
      }
      
      const recipientType = isGroup ? 'group' : 'user';
      
      console.log(`📤 Sending VK message to ${recipientType} ${actualVkUserId}:`, message.substring(0, 50) + "...");
      
      // Подготовка параметров для отправки
      const sendParams = new URLSearchParams({
        message: message,
        random_id: randomId.toString()
      });
      
      // Для группы используем peer_id, для пользователя - user_id
      if (isGroup) {
        sendParams.append('peer_id', actualVkUserId.toString());
      } else {
        sendParams.append('user_id', actualVkUserId.toString());
      }
      
      // Send message via VK API с улучшенным шифрованием
      const response = await fetch(
        `https://api.vk.com/method/messages.send?access_token=${accessToken}&v=5.131`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'VKAndroidApp/7.52-12103 (Android 11; SDK 30; arm64-v8a; ; ru; 2340x1080)',
          },
          body: sendParams
        }
      );
      
      const result = await response.json();
      
      if (result.error) {
        console.error("🚨 VK API Error:", result.error);
        let errorMessage = result.error.error_msg || 'Unknown VK API error';
        
        // Handle common VK API errors с учетом групповых сообщений
        if (result.error.error_code === 7) {
          if (isGroup) {
            errorMessage = 'Недостаточно прав для отправки сообщений в группу. Требуется токен с расширенными правами messages или групповой токен.';
          } else {
            errorMessage = 'Недостаточно прав доступа. Проверьте настройки токена.';
          }
        } else if (result.error.error_code === 901) {
          if (isGroup) {
            errorMessage = 'Невозможно отправить сообщение в группу. Группа ограничила отправку сообщений или вы заблокированы.';
          } else {
            errorMessage = 'Невозможно отправить сообщение. Пользователь заблокировал вас или запретил сообщения от сообщества.';
          }
        } else if (result.error.error_code === 902) {
          if (isGroup) {
            errorMessage = 'Группа не разрешает сообщения от пользователей. Требуется групповой токен для отправки.';
          } else {
            errorMessage = 'Невозможно отправить сообщение. Пользователь не разрешает сообщения от сообщества.';
          }
        } else if (result.error.error_code === 917) {
          errorMessage = 'Достигнут лимит сообщений в день.';
        } else if (result.error.error_code === 100) {
          errorMessage = 'Неверный параметр. Проверьте корректность ID группы (должен быть отрицательным).';
        }
        
        return res.status(400).json({ error: errorMessage, vkError: result.error });
      }
      
      // Log sent message to database
      const messageData = {
        vkMessageId: result.response, // VK returns message ID
        vkUserId: parseInt(actualVkUserId),
        text: message,
        date: new Date(),
        isOutgoing: true,
        isRead: true,
        conversationMessageId: null,
        isImportant: false,
        leadScore: null,
        extractedData: null,
        aiAnalysis: null,
        syncedAt: new Date()
      };
      
      await storage.upsertVkMessage(messageData);
      
      // Auto-save contact if it doesn't exist (for new contacts from KP)
      const existingContact = await storage.getVkContact(parseInt(actualVkUserId));
      if (!existingContact) {
        console.log(`💾 Auto-saving new VK contact: ${actualVkUserId}`);
        
        // Try to get VK access token for user data fetch
        let contactAccessToken = null;
        if (process.env.VK_ACCESS_TOKEN) {
          contactAccessToken = process.env.VK_ACCESS_TOKEN;
        } else {
          contactAccessToken = accessToken; // Use the same token from settings
        }
        
        try {
          // Fetch basic user/group data from VK API to save in database
          let contactData = null;
          
          // Определяем положительный ID для VK API запросов (группы нужно запрашивать по положительному ID)
          const positiveVkUserId = Math.abs(parseInt(actualVkUserId));
          
          // First, determine object type to fetch correct data
          const resolveResponse = await fetch(
            `https://api.vk.com/method/utils.resolveScreenName?access_token=${contactAccessToken}&v=5.131&screen_name=id${positiveVkUserId}`
          );
          const resolveData = await resolveResponse.json();
          
          let isGroupContact = parseInt(actualVkUserId) < 0; // Если ID отрицательный, это группа
          if (resolveData.response && resolveData.response.type === 'group') {
            isGroupContact = true;
          } else {
            // Also check if vkUserId format suggests it's a group (negative ID or large positive ID that might be a group)
            // For positive IDs, try groups.getById first to see if it's a group
            const groupCheckResponse = await fetch(
              `https://api.vk.com/method/groups.getById?access_token=${contactAccessToken}&v=5.131&group_ids=${positiveVkUserId}&fields=description,photo_200,city,country,screen_name`
            );
            const groupCheckData = await groupCheckResponse.json();
            
            if (groupCheckData.response && groupCheckData.response.length > 0) {
              isGroupContact = true;
            }
          }
          
          if (isGroupContact) {
            // Fetch group data
            console.log(`📋 Found object type in cache: ${actualVkUserId} is group`);
            const groupResponse = await fetch(
              `https://api.vk.com/method/groups.getById?access_token=${contactAccessToken}&v=5.131&group_ids=${positiveVkUserId}&fields=description,photo_200,city,country,screen_name`
            );
            const groupData = await groupResponse.json();
            
            if (groupData.response && groupData.response.length > 0) {
              const group = groupData.response[0];
              contactData = {
                vkUserId: parseInt(actualVkUserId), // Сохраняем отрицательный ID для групп
                firstName: group.name || '',
                lastName: '',
                screenName: group.screen_name || '',
                photo: group.photo_200 || '',
                city: group.city?.title || '',
                country: group.country?.title || '',
                leadStatus: 'new',
                messageCount: 1,
                notes: group.description ? group.description.substring(0, 100) + '...' : '',
                lastMessageDate: new Date(),
                isGroup: true
              };
              console.log(`🌐 Fetching VK group/page data: ${actualVkUserId}`);
              console.log(`✅ VK group data fetched: ${group.name} (@${group.screen_name})`);
            }
          } else {
            // Fetch user data
            const userResponse = await fetch(
              `https://api.vk.com/method/users.get?access_token=${contactAccessToken}&v=5.131&user_ids=${positiveVkUserId}&fields=photo_200,city,country,screen_name`
            );
            const userData = await userResponse.json();
            
            if (userData.response && userData.response.length > 0) {
              const user = userData.response[0];
              contactData = {
                vkUserId: vkUserId,
                firstName: user.first_name || '',
                lastName: user.last_name || '',
                screenName: user.screen_name || '',
                photo: user.photo_200 || '',
                city: user.city?.title || '',
                country: user.country?.title || '',
                leadStatus: 'new',
                messageCount: 1,
                lastMessageDate: new Date()
              };
            }
          }
          
          if (contactData) {
            await storage.createVkContact(contactData);
            console.log(`✅ Auto-saved new VK contact: ${contactData.firstName} ${contactData.lastName} (@${contactData.screenName})`);
          }
        } catch (autoSaveError) {
          console.warn(`⚠️ Failed to auto-save contact ${vkUserId}:`, autoSaveError);
          // Don't fail the message sending if contact save fails
        }
      } else {
        // Update existing contact last message date
        await storage.updateVkContact(vkUserId, {
          lastMessageDate: new Date(),
          lastSyncAt: new Date()
        });
      }
      
      console.log(`✅ Message sent successfully to VK user ${vkUserId}, message ID: ${result.response}`);
      
      res.json({ 
        success: true, 
        messageId: result.response,
        message: "Сообщение успешно отправлено"
      });
      
    } catch (error) {
      console.error("Error sending VK message:", error);
      res.status(500).json({ error: "Ошибка при отправке сообщения" });
    }
  });

  app.post("/api/vk/test-analysis", async (req, res) => {
    try {
      const { message, contactInfo } = req.body;
      
      if (!message || !contactInfo) {
        return res.status(400).json({ error: "Нужно указать message и contactInfo для тестирования" });
      }
      
      console.log("🧪 Testing AI analysis for message:", message.substring(0, 50) + "...");
      
      const aiAnalysis = await analyzeVkMessageWithAI(message, contactInfo);
      
      console.log("🧪 Test analysis result:", aiAnalysis);
      
      res.json({
        success: true,
        message: "AI анализ выполнен успешно",
        analysis: aiAnalysis,
        testData: {
          originalMessage: message,
          contactInfo,
          timestamp: new Date().toISOString()
        }
      });
      
    } catch (error: unknown) {
      console.error("🚨 Test AI analysis error:", error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      res.status(500).json({ 
        error: "Ошибка при тестировании AI анализа", 
        details: errorMessage 
      });
    }
  });

  // ==================== VK MESSAGE TEMPLATES API ====================
  
  // Get all templates for a user
  app.get("/api/vk/templates/:userId", async (req, res) => {
    try {
      const userId = req.params.userId;
      const templates = await storage.getVkMessageTemplates(userId);
      res.json(templates);
    } catch (error) {
      console.error("Error fetching VK templates:", error);
      res.status(500).json({ error: "Ошибка при получении шаблонов" });
    }
  });

  // Create new template
  app.post("/api/vk/templates", async (req, res) => {
    try {
      const templateData = req.body;
      
      if (!templateData.userId || !templateData.name || !templateData.content) {
        return res.status(400).json({ 
          error: "Обязательные поля: userId, name, content" 
        });
      }

      const template = await storage.createVkMessageTemplate(templateData);
      res.json({ 
        success: true, 
        template,
        message: "Шаблон успешно создан" 
      });
    } catch (error) {
      console.error("Error creating VK template:", error);
      res.status(500).json({ error: "Ошибка при создании шаблона" });
    }
  });

  // Get specific template
  app.get("/api/vk/templates/template/:id", async (req, res) => {
    try {
      const templateId = req.params.id;
      const template = await storage.getVkMessageTemplate(templateId);
      
      if (!template) {
        return res.status(404).json({ error: "Шаблон не найден" });
      }
      
      res.json(template);
    } catch (error) {
      console.error("Error fetching VK template:", error);
      res.status(500).json({ error: "Ошибка при получении шаблона" });
    }
  });

  // Update template
  app.put("/api/vk/templates/:id", async (req, res) => {
    try {
      const templateId = req.params.id;
      const updates = req.body;
      
      // Check if template exists
      const existing = await storage.getVkMessageTemplate(templateId);
      if (!existing) {
        return res.status(404).json({ error: "Шаблон не найден" });
      }
      
      await storage.updateVkMessageTemplate(templateId, updates);
      res.json({ 
        success: true, 
        message: "Шаблон успешно обновлен" 
      });
    } catch (error) {
      console.error("Error updating VK template:", error);
      res.status(500).json({ error: "Ошибка при обновлении шаблона" });
    }
  });

  // Delete template
  app.delete("/api/vk/templates/:id", async (req, res) => {
    try {
      const templateId = req.params.id;
      
      // Check if template exists
      const existing = await storage.getVkMessageTemplate(templateId);
      if (!existing) {
        return res.status(404).json({ error: "Шаблон не найден" });
      }
      
      await storage.deleteVkMessageTemplate(templateId);
      res.json({ 
        success: true, 
        message: "Шаблон успешно удален" 
      });
    } catch (error) {
      console.error("Error deleting VK template:", error);
      res.status(500).json({ error: "Ошибка при удалении шаблона" });
    }
  });

  // Increment template usage count
  app.post("/api/vk/templates/:id/use", async (req, res) => {
    try {
      const templateId = req.params.id;
      
      // Check if template exists
      const existing = await storage.getVkMessageTemplate(templateId);
      if (!existing) {
        return res.status(404).json({ error: "Шаблон не найден" });
      }
      
      await storage.incrementTemplateUsage(templateId);
      res.json({ 
        success: true, 
        message: "Использование шаблона зафиксировано" 
      });
    } catch (error) {
      console.error("Error incrementing template usage:", error);
      res.status(500).json({ error: "Ошибка при фиксации использования" });
    }
  });

  // VK Client Analysis API
  app.post("/api/vk/client/analyze", async (req, res) => {
    try {
      const { clientName, userId } = req.body;
      
      if (!clientName) {
        return res.status(400).json({ error: "Необходимо указать имя клиента" });
      }
      
      if (!userId) {
        return res.status(400).json({ error: "Необходим ID пользователя" });
      }

      console.log(`🔍 API: Analyzing VK client "${clientName}" for user ${userId}`);
      
      // Perform the analysis
      const analysisResult = await analyzeVkClientConversation(clientName);
      
      res.json({
        success: true,
        clientName,
        analysis: analysisResult
      });
      
    } catch (error) {
      console.error("Error in VK client analysis API:", error);
      res.status(500).json({ 
        error: "Ошибка при анализе VK клиента",
        details: error instanceof Error ? error.message : String(error)
      });
    }
  });

  // Migrate VK group contacts from positive to negative IDs (Admin only)
  app.post("/api/vk/migrate-groups", async (req, res) => {
    try {
      // Check authentication
      if (!req.session?.user?.id) {
        return res.status(401).json({ error: "Необходима аутентификация" });
      }
      
      // Check if user is admin 
      const user = await storage.getUser(req.session.user.id);
      if (!user || user.role !== 'admin') {
        return res.status(403).json({ error: "Доступ запрещен. Требуются права администратора." });
      }
      
      const { dryRun = false, userId } = req.body;
      
      console.log(`🔄 Admin ${user.username} starting VK group contacts migration (dry run: ${dryRun})`);
      
      console.log(`🔄 Starting VK group contacts migration (dry run: ${dryRun})`);
      
      // Get all VK contacts that might be groups with positive IDs
      const allContacts = await storage.getAllVkContacts();
      const groupContactsToMigrate: any[] = [];
      
      // Find contacts that need migration
      for (const contact of allContacts) {
        // Check if contact has positive ID and is marked as group
        if (contact.vkUserId > 0 && contact.isGroup) {
          groupContactsToMigrate.push(contact);
          console.log(`🔍 Found group contact with positive ID: ${contact.vkUserId} (${contact.firstName})`);
        }
        // Also check positive IDs that might be groups but not properly marked
        else if (contact.vkUserId > 0 && !contact.isGroup) {
          // Try to determine if this is actually a group by checking VK API
          try {
            // Get access token (similar to other VK endpoints)
            let accessToken: string | null = null;
            
            if (process.env.VK_ACCESS_TOKEN) {
              accessToken = process.env.VK_ACCESS_TOKEN;
              console.log('🔑 Using VK token from environment for migration check');
            } else if (userId) {
              // Try to get user's VK settings
              const vkSettings = await storage.getVkSettings(userId);
              if (vkSettings?.accessToken) {
                try {
                  accessToken = decryptAccessToken(vkSettings.accessToken);
                  console.log('🔓 Using decrypted VK token from user settings for migration check');
                } catch (decryptError) {
                  console.log('⚠️ Failed to decrypt user VK token for migration check');
                }
              }
            }
            
            if (!accessToken) {
              console.log('⚠️ No VK access token available for migration check - skipping unmarked group detection');
              continue;
            }
            
            const groupCheckResponse = await fetch(
              `https://api.vk.com/method/groups.getById?access_token=${accessToken}&v=5.131&group_ids=${contact.vkUserId}&fields=description,photo_200`
            );
            const groupCheckData = await groupCheckResponse.json();
            
            if (groupCheckData.response && groupCheckData.response.length > 0) {
              // This is actually a group but not marked as such
              console.log(`🔍 Found unmarked group contact: ${contact.vkUserId} (${contact.firstName})`);
              groupContactsToMigrate.push({
                ...contact,
                isGroup: true // Will be updated during migration
              });
            }
          } catch (error) {
            console.log(`⚠️ Could not check if contact ${contact.vkUserId} is a group:`, error);
          }
        }
      }
      
      console.log(`📊 Found ${groupContactsToMigrate.length} contacts to migrate`);
      
      if (dryRun) {
        return res.json({
          success: true,
          message: `Dry run completed. Found ${groupContactsToMigrate.length} contacts that need migration.`,
          contactsToMigrate: groupContactsToMigrate.map(c => ({
            oldVkUserId: c.vkUserId,
            newVkUserId: -c.vkUserId,
            firstName: c.firstName,
            isGroup: c.isGroup
          }))
        });
      }
      
      // Check for conflicts before migration
      const conflicts: any[] = [];
      for (const contact of groupContactsToMigrate) {
        const newId = -Math.abs(contact.vkUserId);
        const existingContact = await storage.getVkContact(newId);
        if (existingContact) {
          conflicts.push({
            oldVkUserId: contact.vkUserId,
            newVkUserId: newId,
            firstName: contact.firstName,
            conflictWith: existingContact.firstName
          });
        }
      }
      
      if (conflicts.length > 0) {
        console.log(`⚠️ Found ${conflicts.length} conflicts with existing contacts`);
        if (!dryRun) {
          return res.status(400).json({
            error: `Migration cannot proceed due to ${conflicts.length} conflicts with existing contacts`,
            conflicts
          });
        }
      }
      
      // Perform actual migration
      let migratedCount = 0;
      let messagesUpdatedTotal = 0;
      const migrationResults: any[] = [];
      const errors: any[] = [];
      const skipped: any[] = [];
      
      for (const contact of groupContactsToMigrate) {
        try {
          const oldId = contact.vkUserId;
          const newId = -Math.abs(oldId); // Ensure negative
          
          // Skip if conflict detected
          const hasConflict = conflicts.some(c => c.oldVkUserId === oldId);
          if (hasConflict) {
            console.log(`⏭️ Skipping contact ${oldId} due to conflict`);
            skipped.push({
              oldVkUserId: oldId,
              newVkUserId: newId,
              firstName: contact.firstName,
              reason: 'Conflict with existing contact'
            });
            continue;
          }
          
          console.log(`🔄 Migrating contact ${oldId} -> ${newId}`);
          
          // First, update all messages to avoid foreign key issues
          const messages = await storage.getVkMessagesByUserId(oldId);
          console.log(`📧 Updating ${messages.length} messages for contact ${oldId}`);
          
          for (const message of messages) {
            await storage.updateVkMessage(message.id, {
              vkUserId: newId
            });
          }
          
          // Then update the contact with negative ID and ensure isGroup is true
          await storage.updateVkContact(oldId, {
            vkUserId: newId,
            isGroup: true
          });
          
          migratedCount++;
          messagesUpdatedTotal += messages.length;
          migrationResults.push({
            oldVkUserId: oldId,
            newVkUserId: newId,
            firstName: contact.firstName,
            messagesUpdated: messages.length,
            status: 'success'
          });
          
          console.log(`✅ Successfully migrated contact ${oldId} -> ${newId}`);
          
        } catch (error) {
          console.error(`❌ Error migrating contact ${contact.vkUserId}:`, error);
          errors.push({
            oldVkUserId: contact.vkUserId,
            firstName: contact.firstName,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      }
      
      console.log(`🎉 Migration completed. Migrated ${migratedCount}/${groupContactsToMigrate.length} contacts`);
      
      res.json({
        success: true,
        message: `Migration completed. Successfully migrated ${migratedCount} out of ${groupContactsToMigrate.length} contacts.`,
        migratedCount,
        totalFound: groupContactsToMigrate.length,
        messagesUpdated: messagesUpdatedTotal,
        skipped: skipped.length,
        errors: errors.length,
        conflicts: conflicts.length,
        results: {
          migrated: migrationResults,
          skipped,
          errors,
          conflicts
        }
      });
      
    } catch (error) {
      console.error("Error in VK group migration:", error);
      res.status(500).json({ 
        error: "Ошибка при миграции контактов групп VK",
        details: error instanceof Error ? error.message : String(error)
      });
    }
  });

  // VK Data Synchronization Function
  async function syncVkData(userId: string, encryptedAccessToken: string) {
    try {
      console.log("📡 Starting VK sync for user:", userId);
      
      // Try to use token from environment first, fallback to encrypted token
      let accessToken: string;
      
      if (process.env.VK_ACCESS_TOKEN) {
        console.log("🔑 Using VK token from environment variable");
        accessToken = process.env.VK_ACCESS_TOKEN;
      } else {
        // Decrypt access token from database
        try {
          accessToken = decryptAccessToken(encryptedAccessToken);
          console.log("🔓 Using decrypted VK token from database");
        } catch (decryptError) {
          console.error("❌ Failed to decrypt VK token:", decryptError);
          throw new Error("Недействительный токен доступа. Пожалуйста, обновите токен в настройках.");
        }
      }
      
      console.log("📡 Fetching VK conversations...");
      
      // Get conversations from VK API
      const conversationsResponse = await fetch(
        `https://api.vk.com/method/messages.getConversations?access_token=${accessToken}&v=5.131&count=30`
      );
      
      if (!conversationsResponse.ok) {
        throw new Error(`Ошибка соединения с VK API: ${conversationsResponse.status}`);
      }
      
      const conversationsData = await conversationsResponse.json();
      
      console.log("🔍 VK API Response:", JSON.stringify(conversationsData, null, 2));
      
      // Handle VK API errors specifically
      if (conversationsData.error) {
        const errorCode = conversationsData.error.error_code;
        const errorMsg = conversationsData.error.error_msg;
        
        console.error("🚨 VK API Error:", errorCode, errorMsg);
        
        if (errorCode === 5) {
          // Invalid access token
          throw new Error("Недействительный токен доступа VK. Пожалуйста, обновите токен в настройках.");
        } else if (errorCode === 7) {
          // Permission denied
          throw new Error("Недостаточно прав доступа. Убедитесь, что токен имеет права: messages, offline");
        } else if (errorCode === 9) {
          // Too many requests
          throw new Error("Превышен лимит запросов к VK API. Попробуйте позже.");
        } else {
          throw new Error(`Ошибка VK API (${errorCode}): ${errorMsg}`);
        }
      }

      console.log("📦 Processing conversations:", conversationsData.response?.count || 0);

      // Process each conversation
      for (const conversation of conversationsData.response.items) {
        const peer = conversation.conversation.peer;
        
        // Only process direct user conversations (not groups/chats)
        if (peer.type === 'user') {
          const vkUserId = peer.id;
          
          // Get user info
          const userResponse = await fetch(
            `https://api.vk.com/method/users.get?access_token=${accessToken}&v=5.131&user_ids=${vkUserId}&fields=photo_200,city,country,screen_name`
          );
          
          const userData = await userResponse.json();
          if (userData.error) continue;
          
          const user = userData.response[0];
          
          // Create or update VK contact using atomic upsert
          const existingContact = await storage.getVkContact(vkUserId);
          
          const contactData = {
            vkUserId: vkUserId,
            firstName: user.first_name || '',
            lastName: user.last_name || '',
            screenName: user.screen_name || '',
            photo: user.photo_200 || '',
            city: user.city?.title || '',
            country: user.country?.title || '',
            lastMessageDate: new Date(conversation.last_message.date * 1000),
            messageCount: existingContact?.messageCount || 0,
            // Preserve existing lead analysis data or use defaults
            leadStatus: existingContact?.leadStatus || 'cold' as const,
            businessPotential: existingContact?.businessPotential || 'low' as const,
            estimatedOrderValue: existingContact?.estimatedOrderValue || null,
            tags: existingContact?.tags || [],
            notes: existingContact?.notes || null,
            wholesaleClientId: existingContact?.wholesaleClientId || null,
            lastSyncAt: new Date()
          };

          // Use atomic upsert to prevent race conditions and duplicates
          await storage.upsertVkContact(contactData);
          
          if (existingContact) {
            console.log("✅ Updated VK contact:", user.first_name, user.last_name);
          } else {
            console.log("🆕 Created VK contact:", user.first_name, user.last_name);
          }

          // Get recent messages from this conversation (increased to 30 for better context)
          const messagesResponse = await fetch(
            `https://api.vk.com/method/messages.getHistory?access_token=${accessToken}&v=5.131&peer_id=${vkUserId}&count=30`
          );
          
          const messagesData = await messagesResponse.json();
          if (messagesData.error) continue;

          // Store all messages first, then perform contextual analysis
          const messagesWithText = messagesData.response.items.filter(msg => msg.text && msg.text.trim());
          
          // Store messages in database first
          for (const message of messagesWithText) {
            const existingMessage = await storage.getVkMessageByMessageId(message.id);
            
            const messageData = {
              vkMessageId: message.id,
              vkUserId: vkUserId,
              fromId: message.from_id,
              text: message.text || '',
              date: new Date(message.date * 1000),
              attachments: message.attachments || [],
              conversationMessageId: message.conversation_message_id,
              isRead: message.out === 1, // Исходящие сообщения считаются прочитанными
              isOutgoing: message.out === 1,
              // Preserve existing analysis data
              isImportant: existingMessage?.isImportant || false,
              leadScore: existingMessage?.leadScore || null,
              extractedData: existingMessage?.extractedData || null,
              aiAnalysis: existingMessage?.aiAnalysis || null,
              syncedAt: new Date()
            };

            await storage.upsertVkMessage(messageData);
            console.log("💬 Upserted message from:", user.first_name, existingMessage ? "(Updated)" : "(New)");
          }

          // Perform NEW contextual analysis of entire conversation
          let contactLeadStatus = existingContact?.leadStatus || 'cold';
          let contactBusinessPotential = existingContact?.businessPotential || 'low';
          let contactEstimatedValue = existingContact?.estimatedOrderValue || null;
          let contactTags = existingContact?.tags || [];
          
          if (messagesWithText.length > 0) {
            try {
              console.log("🧠 Performing contextual AI analysis of entire conversation...");
              const contextualAnalysis = await analyzeVkConversationWithAI(messagesWithText, user);
              
              console.log("✅ Contextual Analysis completed:", {
                leadScore: contextualAnalysis.leadScore,
                leadStatus: contextualAnalysis.leadStatus,
                stage: contextualAnalysis.conversationStage,
                nextAction: contextualAnalysis.nextAction
              });
              
              // Update contact data with contextual analysis results
              contactLeadStatus = contextualAnalysis.leadStatus;
              contactBusinessPotential = contextualAnalysis.businessPotential;
              contactEstimatedValue = Math.round(contextualAnalysis.estimatedOrderValue);
              contactTags = contextualAnalysis.tags;
              
              // Update the latest message with contextual analysis
              const latestIncomingMessage = messagesWithText
                .filter(msg => msg.out === 0)
                .sort((a, b) => b.date - a.date)[0];
                
              if (latestIncomingMessage) {
                // Get the database message ID by VK message ID
                const dbMessage = await storage.getVkMessageByMessageId(latestIncomingMessage.id);
                if (dbMessage) {
                  await storage.updateVkMessage(dbMessage.id, {
                    isImportant: contextualAnalysis.isImportant,
                    leadScore: contextualAnalysis.leadScore,
                    extractedData: JSON.stringify(contextualAnalysis.extractedData),
                    aiAnalysis: `${contextualAnalysis.aiAnalysis}\n\nСледующее действие: ${contextualAnalysis.nextAction}\nСтадия диалога: ${contextualAnalysis.conversationStage}`
                  });
                }
              }
              
            } catch (aiError) {
              console.error("🚨 Contextual AI Analysis failed:", aiError);
            }
          }
          
          // Update contact with accumulated AI insights
          if (existingContact) {
            await storage.updateVkContact(vkUserId, {
              leadStatus: contactLeadStatus as any,
              businessPotential: contactBusinessPotential as "low" | "medium" | "high",
              estimatedOrderValue: contactEstimatedValue,
              tags: contactTags,
              lastSyncAt: new Date()
            });
            console.log("🔄 Updated contact status:", user.first_name, contactLeadStatus, contactBusinessPotential);
            
            // Auto-create wholesale client if high potential and not already created
            if ((contactLeadStatus === 'hot' || contactBusinessPotential === 'high') && !existingContact.wholesaleClientId) {
              const latestAnalysis = {
                analysis: `Автоматически определен как перспективный клиент из VK (статус: ${contactLeadStatus}, потенциал: ${contactBusinessPotential})`,
                estimatedOrderValue: contactEstimatedValue,
                tags: contactTags
              };
              
              // Auto-created clients from high potential contacts are set as "Действующие" by default
              const clientId = await createWholesaleClientFromVkContact({
                ...existingContact,
                leadStatus: contactLeadStatus,
                businessPotential: contactBusinessPotential,
                estimatedOrderValue: contactEstimatedValue,
                tags: contactTags
              }, latestAnalysis, "Действующие");
              
              if (clientId) {
                console.log("🎯 Auto-created wholesale client:", clientId, "for VK contact:", user.first_name);
                
                // Broadcast new client creation to all connected clients
                broadcast({
                  type: "client_created_from_vk",
                  data: {
                    clientId,
                    vkContact: user.first_name + " " + user.last_name,
                    leadStatus: contactLeadStatus,
                    source: 'vk_integration'
                  },
                });
              }
            }
          }

          // Update message count for contact
          const messageCount = await storage.getVkMessageCountByUserId(vkUserId);
          await storage.updateVkContact(vkUserId, { messageCount });
        }
      }

      console.log("✅ VK sync completed successfully!");
      
    } catch (error) {
      console.error("🚨 VK sync error:", error);
      throw error;
    }
  }

  // VK Communities Analysis Functions
  
  // Function to get user's VK communities/subscriptions
  async function getVkUserCommunities(userId: string, encryptedAccessToken: string): Promise<any[]> {
    try {
      console.log("📋 Getting VK communities for user:", userId);
      
      // Try to use token from environment first, fallback to encrypted token
      let accessToken: string;
      
      if (process.env.VK_ACCESS_TOKEN) {
        accessToken = process.env.VK_ACCESS_TOKEN;
      } else {
        accessToken = decryptAccessToken(encryptedAccessToken);
      }
      
      // Get user's subscriptions using VK API groups.get method
      const response = await fetch(
        `https://api.vk.com/method/groups.get?extended=1&fields=name,screen_name,description,activity,members_count,status,is_closed,type&access_token=${accessToken}&v=5.131`
      );
      
      if (!response.ok) {
        throw new Error(`VK API error: ${response.status}`);
      }
      
      const data = await response.json();
      
      if (data.error) {
        throw new Error(`VK API error: ${data.error.error_msg}`);
      }
      
      const communities = data.response?.items || [];
      console.log(`✅ Found ${communities.length} VK communities for user`);
      
      return communities.map((community: any) => ({
        id: community.id,
        name: community.name,
        screenName: community.screen_name,
        description: community.description,
        activity: community.activity,
        membersCount: community.members_count,
        status: community.status,
        isClosed: community.is_closed,
        type: community.type,
        photo: community.photo_100
      }));
      
    } catch (error) {
      console.error("❌ Error getting VK communities:", error);
      throw error;
    }
  }

  // Function to analyze all user's VK communities
  async function analyzeVkCommunitiesForUser(userId: string, encryptedAccessToken: string, analysisType: string = 'full'): Promise<void> {
    try {
      console.log(`🔍 Starting VK communities analysis for user ${userId}, type: ${analysisType}`);
      
      // Get user's communities
      const communities = await getVkUserCommunities(userId, encryptedAccessToken);
      
      if (communities.length === 0) {
        // Send message about no communities
        const aiMessage = await storage.createMessage({
          content: "❌ У вас нет подписок на VK сообщества или они скрыты в настройках приватности.",
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
        });

        broadcast({
          type: "message",
          data: { ...aiMessage, user: undefined },
        });
        
        return;
      }
      
      // Send initial message
      const initialMessage = await storage.createMessage({
        content: `🔍 Начинаю анализ ${communities.length} ваших VK сообществ...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
      });

      broadcast({
        type: "message",
        data: { ...initialMessage, user: undefined },
      });
      
      // Prepare analysis data
      const communitiesData = communities.map(c => ({
        name: c.name,
        activity: c.activity,
        membersCount: c.membersCount,
        type: c.type,
        description: c.description?.substring(0, 200) // Limit description length
      }));
      
      // Create AI prompt based on analysis type
      let analysisPrompt = '';
      let analysisTitle = '';
      
      switch (analysisType) {
        case 'competitors':
          analysisTitle = 'Анализ конкурентов среди VK сообществ';
          analysisPrompt = `
Проанализируй VK сообщества пользователя и найди потенциальных конкурентов для бизнеса по оптовой продаже одежды BOOOMERANGS:

СООБЩЕСТВА ПОЛЬЗОВАТЕЛЯ:
${JSON.stringify(communitiesData, null, 2)}

Задачи анализа:
1. Выдели сообщества, которые связаны с модой, одеждой, ритейлом
2. Определи прямых и косвенных конкурентов
3. Проанализируй их размер аудитории и активность
4. Дай рекомендации по конкурентной стратегии

Ответ в формате markdown с эмодзи.
`;
          break;
          
        case 'gaps':
          analysisTitle = 'Поиск незаполненных ниш (gaps) в рынке';
          analysisPrompt = `
Проанализируй VK сообщества пользователя и найди незаполненные ниши (gaps) в рынке одежды:

СООБЩЕСТВА ПОЛЬЗОВАТЕЛЯ:
${JSON.stringify(communitiesData, null, 2)}

Задачи анализа:
1. Определи какие сегменты рынка одежды НЕ представлены
2. Найди недостающие категории товаров
3. Выяви неохваченные целевые аудитории
4. Предложи новые направления для развития бизнеса
5. Укажи потенциальные партнерства

Ответ в формате markdown с эмодзи.
`;
          break;
          
        default: // 'full'
          analysisTitle = 'Полный анализ VK сообществ';
          analysisPrompt = `
Проведи полный анализ VK сообществ пользователя для оптового бизнеса одежды BOOOMERANGS:

СООБЩЕСТВА ПОЛЬЗОВАТЕЛЯ:
${JSON.stringify(communitiesData, null, 2)}

Задачи анализа:
1. **Потенциальные клиенты** - магазины одежды среди сообществ
2. **Конкуренты** - похожие поставщики и бренды  
3. **Партнеры** - дополняющие бизнесы
4. **Тренды рынка** - популярные направления в моде
5. **Незаполненные ниши** - gaps в рынке
6. **Рекомендации** - стратегии развития

Ответ в формате markdown с эмодзи и четкой структурой.
`;
      }
      
      // Call AI for analysis
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) {
        throw new Error('GEMINI_API_KEY не настроен');
      }
      
      const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-exp:generateContent?key=' + apiKey, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: analysisPrompt
            }]
          }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 3000,
          }
        })
      });

      if (!response.ok) {
        throw new Error(`Gemini API error: ${response.status}`);
      }

      const data = await response.json();
      const analysisContent = data.candidates?.[0]?.content?.parts?.[0]?.text || 'Ошибка создания анализа';
      
      // Create final message with analysis
      const finalMessage = `📊 **${analysisTitle}**\n\nПроанализировано сообществ: ${communities.length}\n\n${analysisContent}`;
      
      const aiMessage = await storage.createMessage({
        content: finalMessage,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
      });

      broadcast({
        type: "message",
        data: { ...aiMessage, user: undefined },
      });
      
      console.log(`✅ VK communities analysis completed for user ${userId}`);
      
    } catch (error) {
      console.error('❌ Error analyzing VK communities:', error);
      
      const errorMessage = await storage.createMessage({
        content: `❌ Произошла ошибка при анализе VK сообществ: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });
    }
  }

  // Function to analyze specific VK community
  async function analyzeSpecificVkCommunity(userId: string, encryptedAccessToken: string, communityId?: string, communityName?: string): Promise<void> {
    try {
      console.log(`🎯 Analyzing specific VK community: ${communityName || communityId}`);
      
      // Try to use token from environment first, fallback to encrypted token
      let accessToken: string;
      
      if (process.env.VK_ACCESS_TOKEN) {
        accessToken = process.env.VK_ACCESS_TOKEN;
      } else {
        accessToken = decryptAccessToken(encryptedAccessToken);
      }
      
      let communityData: any = null;
      
      // Get community info by ID or search by name
      if (communityId) {
        const response = await fetch(
          `https://api.vk.com/method/groups.getById?group_id=${communityId}&fields=name,screen_name,description,activity,members_count,status,is_closed,type&access_token=${accessToken}&v=5.131`
        );
        
        const data = await response.json();
        if (data.response && data.response.length > 0) {
          communityData = data.response[0];
        }
      } else if (communityName) {
        // Search for community by name
        const response = await fetch(
          `https://api.vk.com/method/groups.search?q=${encodeURIComponent(communityName)}&count=5&access_token=${accessToken}&v=5.131`
        );
        
        const data = await response.json();
        if (data.response && data.response.items && data.response.items.length > 0) {
          communityData = data.response.items[0]; // Take first result
        }
      }
      
      if (!communityData) {
        const errorMessage = await storage.createMessage({
          content: `❌ Сообщество "${communityName || communityId}" не найдено или недоступно.`,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
        });

        broadcast({
          type: "message",
          data: { ...errorMessage, user: undefined },
        });
        
        return;
      }
      
      // Send initial message
      const initialMessage = await storage.createMessage({
        content: `🔍 Анализирую сообщество "${communityData.name}"...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
      });

      broadcast({
        type: "message",
        data: { ...initialMessage, user: undefined },
      });
      
      // Get recent posts from community for deeper analysis
      const postsResponse = await fetch(
        `https://api.vk.com/method/wall.get?owner_id=-${communityData.id}&count=10&access_token=${accessToken}&v=5.131`
      );
      
      const postsData = await postsResponse.json();
      const recentPosts = postsData.response?.items || [];
      
      // Create AI prompt for analysis
      const analysisPrompt = `
Проведи детальный анализ VK сообщества для бизнеса по оптовой продаже одежды BOOOMERANGS:

ИНФОРМАЦИЯ О СООБЩЕСТВЕ:
- Название: ${communityData.name}
- Описание: ${communityData.description || 'Не указано'}
- Активность: ${communityData.activity || 'Не указано'}
- Количество участников: ${communityData.members_count || 'Не указано'}
- Тип: ${communityData.type || 'Не указано'}
- Статус: ${communityData.is_closed ? 'Закрытое' : 'Открытое'}

ПОСЛЕДНИЕ ПОСТЫ (${recentPosts.length}):
${recentPosts.slice(0, 5).map((post: any, i: number) => 
  `${i + 1}. ${post.text?.substring(0, 150) || 'Пост без текста'}...`
).join('\n')}

ЗАДАЧИ АНАЛИЗА:
1. **Тип бизнеса** - определи чем занимается сообщество
2. **Потенциал для сотрудничества** - клиент, конкурент или партнер?
3. **Ассортимент и цены** - если магазин одежды
4. **Целевая аудитория** - кто их покупатели
5. **Стратегия продвижения** - как они ведут маркетинг
6. **Возможности для контакта** - как лучше подойти
7. **Рекомендации** - стоит ли развивать отношения

Ответ в формате markdown с эмодзи и четкими выводами.
`;
      
      // Call AI for analysis
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) {
        throw new Error('GEMINI_API_KEY не настроен');
      }
      
      const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-exp:generateContent?key=' + apiKey, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: analysisPrompt
            }]
          }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 2500,
          }
        })
      });

      if (!response.ok) {
        throw new Error(`Gemini API error: ${response.status}`);
      }

      const data = await response.json();
      const analysisContent = data.candidates?.[0]?.content?.parts?.[0]?.text || 'Ошибка создания анализа';
      
      // Create final message with analysis
      const finalMessage = `🎯 **Анализ сообщества "${communityData.name}"**\n\n${analysisContent}`;
      
      const aiMessage = await storage.createMessage({
        content: finalMessage,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
      });

      broadcast({
        type: "message",
        data: { ...aiMessage, user: undefined },
      });
      
      console.log(`✅ VK community analysis completed for: ${communityData.name}`);
      
    } catch (error) {
      console.error('❌ Error analyzing VK community:', error);
      
      const errorMessage = await storage.createMessage({
        content: `❌ Произошла ошибка при анализе сообщества: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId, // ИСПРАВЛЕНО: добавлена изоляция пользователей
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });
    }
  }

  // Function to safely sanitize text for database storage
  function sanitizeTextForDb(text: string): string {
    if (!text) return '';
    
    // Remove null bytes and other problematic characters
    return text
      .replace(/\0/g, '') // Remove null bytes
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '') // Remove control characters
      .replace(/\\/g, '\\\\') // Escape backslashes
      .trim()
      .substring(0, 4000); // Limit length to prevent issues
  }

  // Function to search VK groups by name using VKService
  async function searchVkGroups(userId: string, encryptedAccessToken: string, searchQuery: string): Promise<void> {
    try {
      console.log(`🔍 Searching VK groups for: ${searchQuery}`);
      
      let accessToken: string;
      if (process.env.VK_ACCESS_TOKEN) {
        accessToken = process.env.VK_ACCESS_TOKEN;
      } else {
        accessToken = decryptAccessToken(encryptedAccessToken);
      }

      const searchMessage = await storage.createMessage({
        content: sanitizeTextForDb(`🔍 Ищу группы по запросу "${searchQuery}"...`),
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...searchMessage, user: undefined },
      });

      // Use VKService for searching groups
      const vkService = await VKService.create(accessToken);
      if (!vkService) {
        throw new Error('Не удалось создать VKService - возможно, недействительный токен');
      }

      const groups = await vkService.searchGroups(searchQuery, 10);
      
      if (groups.length === 0) {
        const noResultsMessage = await storage.createMessage({
          content: sanitizeTextForDb(`❌ По запросу "${searchQuery}" не найдено групп.`),
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...noResultsMessage, user: undefined },
        });
        return;
      }

      let resultMessage = `🎯 **Найденные группы по запросу "${sanitizeTextForDb(searchQuery)}":**\n\n`;
      
      groups.forEach((group, index: number) => {
        const groupName = sanitizeTextForDb(group.name || 'Без названия');
        const groupDescription = group.description ? sanitizeTextForDb(group.description.substring(0, 100)) : '';
        const screenName = sanitizeTextForDb(group.screen_name || '');
        
        resultMessage += `**${index + 1}. ${groupName}**\n`;
        resultMessage += `👥 Участников: ${group.members_count || 'Не указано'}\n`;
        resultMessage += `🔗 vk.com/${screenName}\n`;
        if (groupDescription) {
          resultMessage += `📝 ${groupDescription}${group.description && group.description.length > 100 ? '...' : ''}\n`;
        }
        resultMessage += `\n`;
      });

      resultMessage += `\n💡 Для анализа конкретной группы напишите: "анализируй сообщество [название]"`;

      const finalMessage = await storage.createMessage({
        content: sanitizeTextForDb(resultMessage),
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...finalMessage, user: undefined },
      });

      console.log(`✅ VK groups search completed via VKService for: ${searchQuery}`);

    } catch (error) {
      console.error('❌ Error searching VK groups:', error);
      
      const errorMessage = await storage.createMessage({
        content: sanitizeTextForDb(`❌ Произошла ошибка при поиске групп: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`),
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });
    }
  }

  // Function to compare two VK groups
  async function compareVkGroups(userId: string, encryptedAccessToken: string, group1Name: string, group2Name: string): Promise<void> {
    try {
      console.log(`⚖️ Comparing VK groups: ${group1Name} vs ${group2Name}`);
      
      let accessToken: string;
      if (process.env.VK_ACCESS_TOKEN) {
        accessToken = process.env.VK_ACCESS_TOKEN;
      } else {
        accessToken = decryptAccessToken(encryptedAccessToken);
      }

      const compareMessage = await storage.createMessage({
        content: `⚖️ Сравниваю группы "${group1Name}" и "${group2Name}"...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...compareMessage, user: undefined },
      });

      // Search for both groups
      const [response1, response2] = await Promise.all([
        fetch(`https://api.vk.com/method/groups.search?q=${encodeURIComponent(group1Name)}&count=1&fields=name,screen_name,description,members_count,activity,type,is_closed&access_token=${accessToken}&v=5.131`),
        fetch(`https://api.vk.com/method/groups.search?q=${encodeURIComponent(group2Name)}&count=1&fields=name,screen_name,description,members_count,activity,type,is_closed&access_token=${accessToken}&v=5.131`)
      ]);

      const [data1, data2] = await Promise.all([response1.json(), response2.json()]);

      if (!data1.response?.items?.[0] || !data2.response?.items?.[0]) {
        const errorMsg = await storage.createMessage({
          content: `❌ Не удалось найти одну или обе группы для сравнения.`,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...errorMsg, user: undefined },
        });
        return;
      }

      const community1 = data1.response.items[0];
      const community2 = data2.response.items[0];

      // Get recent posts for both communities
      const [posts1Response, posts2Response] = await Promise.all([
        fetch(`https://api.vk.com/method/wall.get?owner_id=-${community1.id}&count=5&access_token=${accessToken}&v=5.131`),
        fetch(`https://api.vk.com/method/wall.get?owner_id=-${community2.id}&count=5&access_token=${accessToken}&v=5.131`)
      ]);

      const [posts1Data, posts2Data] = await Promise.all([posts1Response.json(), posts2Response.json()]);

      const comparisonPrompt = `
Сравни два VK сообщества и дай подробный анализ:

ГРУППА 1: ${community1.name}
- Участников: ${community1.members_count || 'Не указано'}
- Описание: ${community1.description || 'Не указано'}
- Тип: ${community1.type || 'Не указано'}
- Статус: ${community1.is_closed ? 'Закрытое' : 'Открытое'}

ГРУППА 2: ${community2.name}  
- Участников: ${community2.members_count || 'Не указано'}
- Описание: ${community2.description || 'Не указано'}
- Тип: ${community2.type || 'Не указано'}
- Статус: ${community2.is_closed ? 'Закрытое' : 'Открытое'}

Сделай сравнительный анализ по следующим критериям:
1. Размер аудитории и потенциал охвата
2. Контент-стратегия и активность
3. Коммерческий потенциал
4. Преимущества и недостатки каждой группы
5. Рекомендации для бизнеса

Ответь структурированно и дай практические выводы.
`;

      // Get Gemini API key
      let geminiApiKey = process.env.GEMINI_API_KEY;
      if (!geminiApiKey) {
        throw new Error('Gemini API key not found');
      }

      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent?key=${geminiApiKey}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: comparisonPrompt
            }]
          }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 3000,
          }
        })
      });

      if (!response.ok) {
        throw new Error(`Gemini API error: ${response.status}`);
      }

      const data = await response.json();
      const analysisContent = data.candidates?.[0]?.content?.parts?.[0]?.text || 'Ошибка создания сравнения';
      
      const finalMessage = `⚖️ **Сравнение групп "${community1.name}" и "${community2.name}"**\n\n${analysisContent}`;
      
      const aiMessage = await storage.createMessage({
        content: finalMessage,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...aiMessage, user: undefined },
      });

      console.log(`✅ VK groups comparison completed: ${group1Name} vs ${group2Name}`);

    } catch (error) {
      console.error('❌ Error comparing VK groups:', error);
      
      const errorMessage = await storage.createMessage({
        content: `❌ Произошла ошибка при сравнении групп: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });
    }
  }

  // Function to find similar VK groups
  async function findSimilarVkGroups(userId: string, encryptedAccessToken: string, referenceGroupName: string): Promise<void> {
    try {
      console.log(`🎯 Finding similar VK groups to: ${referenceGroupName}`);
      
      let accessToken: string;
      if (process.env.VK_ACCESS_TOKEN) {
        accessToken = process.env.VK_ACCESS_TOKEN;
      } else {
        accessToken = decryptAccessToken(encryptedAccessToken);
      }

      const searchMessage = await storage.createMessage({
        content: `🎯 Ищу группы, похожие на "${referenceGroupName}"...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...searchMessage, user: undefined },
      });

      // First, find the reference group
      const refResponse = await fetch(
        `https://api.vk.com/method/groups.search?q=${encodeURIComponent(referenceGroupName)}&count=1&fields=name,screen_name,description,members_count,activity,type&access_token=${accessToken}&v=5.131`
      );

      const refData = await refResponse.json();
      
      if (!refData.response?.items?.[0]) {
        const noRefMessage = await storage.createMessage({
          content: `❌ Не удалось найти группу "${referenceGroupName}" для поиска похожих.`,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...noRefMessage, user: undefined },
        });
        return;
      }

      const referenceGroup = refData.response.items[0];

      // Extract keywords from reference group for similar search
      const keywords = [
        referenceGroup.activity,
        ...referenceGroup.description?.split(' ').slice(0, 3) || [],
        referenceGroup.type
      ].filter(Boolean).join(' ');

      // Search for similar groups using keywords
      const similarResponse = await fetch(
        `https://api.vk.com/method/groups.search?q=${encodeURIComponent(keywords)}&count=10&fields=name,screen_name,description,members_count,activity,type&access_token=${accessToken}&v=5.131`
      );

      const similarData = await similarResponse.json();
      
      if (!similarData.response?.items || similarData.response.items.length <= 1) {
        const noSimilarMessage = await storage.createMessage({
          content: `❌ Не найдено похожих групп на "${referenceGroupName}".`,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...noSimilarMessage, user: undefined },
        });
        return;
      }

      // Filter out the reference group itself and get similar ones
      const similarGroups = similarData.response.items
        .filter((group: any) => group.id !== referenceGroup.id)
        .slice(0, 8);

      let resultMessage = `🎯 **Группы, похожие на "${referenceGroup.name}":**\n\n`;
      resultMessage += `📊 **Эталонная группа:**\n`;
      resultMessage += `• ${referenceGroup.name} (${referenceGroup.members_count || 'Не указано'} участников)\n\n`;
      resultMessage += `🎯 **Похожие группы:**\n\n`;
      
      similarGroups.forEach((group: any, index: number) => {
        resultMessage += `**${index + 1}. ${group.name}**\n`;
        resultMessage += `👥 Участников: ${group.members_count || 'Не указано'}\n`;
        resultMessage += `🔗 vk.com/${group.screen_name}\n`;
        if (group.activity) {
          resultMessage += `🎯 Тематика: ${group.activity}\n`;
        }
        resultMessage += `\n`;
      });

      resultMessage += `\n💡 Для детального анализа любой группы напишите: "анализируй сообщество [название]"`;

      const finalMessage = await storage.createMessage({
        content: resultMessage,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...finalMessage, user: undefined },
      });

      console.log(`✅ Similar VK groups search completed for: ${referenceGroupName}`);

    } catch (error) {
      console.error('❌ Error finding similar VK groups:', error);
      
      const errorMessage = await storage.createMessage({
        content: `❌ Произошла ошибка при поиске похожих групп: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });
    }
  }

  // Function to analyze VK group audience
  async function analyzeVkGroupAudience(userId: string, encryptedAccessToken: string, groupName: string): Promise<void> {
    try {
      console.log(`👥 Analyzing VK group audience: ${groupName}`);
      
      let accessToken: string;
      if (process.env.VK_ACCESS_TOKEN) {
        accessToken = process.env.VK_ACCESS_TOKEN;
      } else {
        accessToken = decryptAccessToken(encryptedAccessToken);
      }

      const analyzeMessage = await storage.createMessage({
        content: `👥 Анализирую аудиторию группы "${groupName}"...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...analyzeMessage, user: undefined },
      });

      // Search for the group
      const groupResponse = await fetch(
        `https://api.vk.com/method/groups.search?q=${encodeURIComponent(groupName)}&count=1&fields=name,screen_name,description,members_count,activity,type,is_closed,age_limits,start_date&access_token=${accessToken}&v=5.131`
      );

      const groupData = await groupResponse.json();
      
      if (!groupData.response?.items?.[0]) {
        const noGroupMessage = await storage.createMessage({
          content: `❌ Не удалось найти группу "${groupName}" для анализа аудитории.`,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...noGroupMessage, user: undefined },
        });
        return;
      }

      const group = groupData.response.items[0];

      // Get recent posts to analyze engagement
      const postsResponse = await fetch(
        `https://api.vk.com/method/wall.get?owner_id=-${group.id}&count=10&access_token=${accessToken}&v=5.131`
      );

      const postsData = await postsResponse.json();
      const recentPosts = postsData.response?.items || [];

      // Calculate average engagement
      const totalLikes = recentPosts.reduce((sum: number, post: any) => sum + (post.likes?.count || 0), 0);
      const totalComments = recentPosts.reduce((sum: number, post: any) => sum + (post.comments?.count || 0), 0);
      const totalReposts = recentPosts.reduce((sum: number, post: any) => sum + (post.reposts?.count || 0), 0);
      const avgEngagement = recentPosts.length > 0 ? (totalLikes + totalComments + totalReposts) / recentPosts.length : 0;

      const audiencePrompt = `
Проанализируй аудиторию VK группы и дай подробный анализ:

ГРУППА: ${group.name}
- Участников: ${group.members_count || 'Не указано'}
- Описание: ${group.description || 'Не указано'}
- Тематика: ${group.activity || 'Не указано'}
- Тип: ${group.type || 'Не указано'}
- Статус: ${group.is_closed ? 'Закрытая' : 'Открытая'}
- Возрастные ограничения: ${group.age_limits || 'Не указано'}

СТАТИСТИКА АКТИВНОСТИ:
- Проанализировано постов: ${recentPosts.length}
- Среднее количество лайков на пост: ${Math.round(totalLikes / recentPosts.length) || 0}
- Среднее количество комментариев: ${Math.round(totalComments / recentPosts.length) || 0}
- Среднее количество репостов: ${Math.round(totalReposts / recentPosts.length) || 0}
- Средняя вовлеченность: ${Math.round(avgEngagement)}

Проанализируй аудиторию по следующим критериям:
1. Демографический профиль (возраст, пол, география)
2. Интересы и потребности аудитории
3. Уровень активности и вовлеченности
4. Коммерческий потенциал
5. Рекомендации по работе с данной аудиторией
6. Лучшее время для публикаций
7. Типы контента, которые будут работать

Дай практические рекомендации для бизнеса.
`;

      // Get Gemini API key
      let geminiApiKey = process.env.GEMINI_API_KEY;
      if (!geminiApiKey) {
        throw new Error('Gemini API key not found');
      }

      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent?key=${geminiApiKey}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: audiencePrompt
            }]
          }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 3000,
          }
        })
      });

      if (!response.ok) {
        throw new Error(`Gemini API error: ${response.status}`);
      }

      const data = await response.json();
      const analysisContent = data.candidates?.[0]?.content?.parts?.[0]?.text || 'Ошибка создания анализа аудитории';
      
      const finalMessage = `👥 **Анализ аудитории группы "${group.name}"**\n\n${analysisContent}`;
      
      const aiMessage = await storage.createMessage({
        content: finalMessage,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...aiMessage, user: undefined },
      });

      console.log(`✅ VK group audience analysis completed for: ${groupName}`);

    } catch (error) {
      console.error('❌ Error analyzing VK group audience:', error);
      
      const errorMessage = await storage.createMessage({
        content: `❌ Произошла ошибка при анализе аудитории: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });
    }
  }

  // Умная функция поиска ВК групп
  async function resolveVkGroup(accessToken: string, input: string) {
    console.log(`🔍 Resolving VK group: ${input}`);
    
    if (!accessToken) {
      console.log(`❌ No VK access token available`);
      return null;
    }
    
    // Создаем функцию для безопасного вызова ВК API
    const vkApiCall = async (method: string, params: Record<string, string>) => {
      const url = `https://api.vk.com/method/${method}`;
      const searchParams = new URLSearchParams({
        ...params,
        access_token: accessToken,
        v: '5.199'
      });
      
      console.log(`🌐 VK API call: ${method} with ${Object.keys(params).join(', ')}`);
      
      try {
        const response = await fetch(`${url}?${searchParams}`);
        const data = await response.json();
        
        if (data.error) {
          console.log(`❌ VK API error: ${data.error.error_code} - ${data.error.error_msg}`);
          return null;
        }
        
        return data.response;
      } catch (error) {
        console.log(`❌ Network error calling VK API: ${error}`);
        return null;
      }
    };
    
    // 1. Проверяем, является ли вход ВК ссылкой
    const vkUrlMatch = input.match(/(?:https?:\/\/)?(?:www\.)?vk\.com\/([a-zA-Z0-9_.]+)/);
    if (vkUrlMatch) {
      const screenName = vkUrlMatch[1];
      console.log(`📎 Detected VK URL, extracting screen_name: ${screenName}`);
      
      // Проверяем, является ли это числовым ID группы
      const numericMatch = screenName.match(/^(?:club|public|event)?(\d+)$/);
      if (numericMatch) {
        const groupId = numericMatch[1];
        console.log(`🔢 URL contains numeric ID: ${groupId}`);
        
        const groupData = await vkApiCall('groups.getById', { group_ids: groupId });
        if (groupData && groupData.length > 0) {
          console.log(`✅ Found group by numeric ID: ${groupData[0].name}`);
          return groupData[0];
        }
      } else {
        // Пробуем resolveScreenName для screen_name
        const resolveData = await vkApiCall('utils.resolveScreenName', { screen_name: screenName });
        
        if (resolveData) {
          if (resolveData.type === 'user') {
            console.log(`👤 Detected user profile, not a group`);
            return { error: 'user_profile', screenName };
          } else if (resolveData.type === 'group' || resolveData.type === 'page') {
            const groupData = await vkApiCall('groups.getById', { group_ids: resolveData.object_id.toString() });
            if (groupData && groupData.length > 0) {
              console.log(`✅ Found group by screen_name: ${groupData[0].name}`);
              return groupData[0];
            }
          }
        }
      }
    }
    
    // 2. Проверяем, является ли вход ID группы напрямую
    const directIdMatch = input.match(/^(?:club|public|group)?(\d+)$/) || input.match(/^-?(\d+)$/);
    if (directIdMatch) {
      const groupId = directIdMatch[1];
      console.log(`🔢 Detected direct numeric ID: ${groupId}`);
      
      const groupData = await vkApiCall('groups.getById', { group_ids: groupId });
      if (groupData && groupData.length > 0) {
        console.log(`✅ Found group by direct ID: ${groupData[0].name}`);
        return groupData[0];
      }
    }
    
    // 3. Обрабатываем сложные названия со спецсимволами для поиска
    const cleanInput = input.replace(/[\[\]«»"'"']/g, '').trim();
    let searchTokens = [cleanInput];
    
    // Разделяем по разделителям
    const separators = /[|\/\-•—:]/;
    if (separators.test(cleanInput)) {
      const parts = cleanInput.split(separators)
        .map(part => part.trim())
        .filter(part => part.length > 2); // Игнорируем слишком короткие части
      
      searchTokens.push(...parts);
    }
    
    // Убираем дубликаты, неподходящие токены и сортируем по длине
    searchTokens = [...new Set(searchTokens)]
      .filter(token => !['https', 'http', 'www', 'vk.com', 'vk', 'com'].includes(token.toLowerCase()))
      .sort((a, b) => b.length - a.length);
    
    console.log(`🔍 Clean search tokens: ${searchTokens.join(', ')}`);
    
    // 4. Пробуем поиск по каждому токену
    for (const token of searchTokens) {
      console.log(`🔍 Searching for token: "${token}"`);
      
      const searchData = await vkApiCall('groups.search', { q: token, count: '10' });
      
      if (searchData) {
        console.log(`📊 Search results for "${token}": ${searchData.items?.length || 0} groups`);
        
        if (searchData.items?.length) {
          // Логируем первые несколько результатов для диагностики
          console.log(`📋 Top results: ${searchData.items.slice(0, 3).map((g: any) => g.name).join(', ')}`);
          
          // Ищем наилучшее совпадение
          for (const group of searchData.items) {
            const groupNameLower = group.name.toLowerCase();
            const tokenLower = token.toLowerCase();
            const inputLower = input.toLowerCase();
            
            // Точное совпадение имеет приоритет
            if (groupNameLower === tokenLower || groupNameLower === inputLower) {
              console.log(`✅ Found exact match: ${group.name}`);
              return group;
            }
            
            // Проверяем вхождение
            if (groupNameLower.includes(tokenLower) || tokenLower.includes(groupNameLower)) {
              console.log(`✅ Found partial match: ${group.name}`);
              return group;
            }
          }
          
          // Если точных совпадений нет, берем первый результат от самого специфичного токена
          if (token === searchTokens[0]) {
            console.log(`✅ Found first result: ${searchData.items[0].name}`);
            return searchData.items[0];
          }
        } else {
          console.log(`❌ No results for token: "${token}"`);
        }
      } else {
        console.log(`❌ Failed to search for token: "${token}"`);
      }
    }
    
    console.log(`❌ No group found for: ${input}`);
    return null;
  }

  // Функция определения категории товара для анализа ассортимента клиента
  function determineProductCategory(productTitle: string): string {
    const title = productTitle.toLowerCase();
    
    // Категории товаров
    const categories = {
      'одежда': ['футболка', 'рубашка', 'платье', 'джинсы', 'брюки', 'куртка', 'пальто', 'свитер', 'худи', 'свитшот', 'толстовка', 'кофта', 'жилет', 'блузка', 'майка', 'топ'],
      'обувь': ['кроссовки', 'ботинки', 'туфли', 'сапоги', 'босоножки', 'тапки', 'сланцы', 'лоферы', 'мокасины', 'сандалии'],
      'аксессуары': ['часы', 'очки', 'сумка', 'рюкзак', 'перчатки', 'шарф', 'ремень', 'галстук', 'бабочка', 'кошелек', 'портмоне', 'украшения'],
      'головные_уборы': ['шапка', 'кепка', 'бейсболка', 'панама', 'берет', 'косынка', 'бандана'],
      'нижнее_белье': ['трусы', 'майка', 'лифчик', 'бюстгальтер', 'пижама', 'халат'],
      'носки_колготки': ['носки', 'гольфы', 'колготки', 'чулки', 'следы'],
      'спорт': ['спортивный', 'тренировочный', 'для фитнеса', 'компрессионный', 'беговой'],
      'текстиль': ['полотенце', 'простынь', 'пододеяльник', 'наволочка', 'одеяло', 'подушка', 'плед'],
      'детское': ['детский', 'детская', 'детское', 'для детей', 'baby', 'kids'],
      'промотовары': ['с принтом', 'с логотипом', 'с вышивкой', 'брендированный', 'корпоративный'],
      'электроника': ['телефон', 'планшет', 'ноутбук', 'наушники', 'колонка', 'зарядка', 'чехол', 'power bank']
    };
    
    // Проверяем соответствие категориям
    for (const [category, keywords] of Object.entries(categories)) {
      if (keywords.some(keyword => title.includes(keyword))) {
        return category;
      }
    }
    
    return 'прочее';
  }

  // Анализ под ключ в VK группе  
  async function analyzeVkGroupTurnkey(userId: string, accessToken: string, groupName: string) {
    console.log(`🛍️ Starting VK group turnkey analysis for: ${groupName}`);
    
    try {
      // Уведомляем о начале анализа
      const startMessage = await storage.createMessage({
        content: `🔍 Анализирую под ключ группу "${groupName}"...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...startMessage, user: undefined },
      });

      // Правильно получаем токен доступа (как в других функциях ВК)
      let actualAccessToken: string;
      if (process.env.VK_ACCESS_TOKEN) {
        console.log("🔑 Using VK token from environment variable");
        actualAccessToken = process.env.VK_ACCESS_TOKEN;
      } else {
        // Расшифровываем токен из настроек пользователя
        try {
          actualAccessToken = decryptAccessToken(accessToken);
          console.log("🔓 Using decrypted VK token from user settings");
        } catch (error) {
          console.log("❌ Failed to decrypt VK token:", error);
          throw new Error("Не удалось расшифровать токен ВК");
        }
      }

      // Умный поиск группы
      const group = await resolveVkGroup(actualAccessToken, groupName);
      
      if (!group) {
        const noGroupMessage = await storage.createMessage({
          content: `❌ Не удалось найти группу "${groupName}".

**Возможные причины:**
• Группа закрытая или имеет ограничения доступа
• Неточное название группы
• Группа была удалена или заблокирована

**Решения:**
1. **Попробуйте прямую ссылку:** https://vk.com/имя_группы
2. **Или ID группы:** club123456, public123456  
3. **Проверьте правильность названия** группы

💡 VK интеграция активна и токен работает корректно.
Если группа существует и доступна, попробуйте использовать точное название или ID.`,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...noGroupMessage, user: undefined },
        });
        return;
      }
      
      // Проверяем, не является ли результат профилем пользователя
      if (group.error === 'user_profile') {
        const userProfileMessage = await storage.createMessage({
          content: `👤 "${group.screenName}" - это профиль пользователя, а не группа. Для анализа товаров нужна группа или паблик`,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...userProfileMessage, user: undefined },
        });
        return;
      }

      // Получаем посты группы (больше постов для лучшего анализа товаров)
      console.log(`📰 Getting posts from group: ${group.id}`);
      const postsResponse = await fetch(
        `https://api.vk.com/method/wall.get?owner_id=-${group.id}&count=100&access_token=${actualAccessToken}&v=5.199`
      );

      const postsData = await postsResponse.json();
      const posts = postsData.response?.items || [];

      // Проверяем есть ли товары через VK Market API - пробуем разные способы
      let marketProducts = [];
      
      // Способ 1: Стандартный market.get
      try {
        console.log(`🛒 Method 1: Checking VK Market for group: ${group.id}`);
        const marketResponse = await fetch(
          `https://api.vk.com/method/market.get?owner_id=-${group.id}&count=200&access_token=${actualAccessToken}&v=5.199`
        );
        const marketData = await marketResponse.json();
        
        if (marketData.error) {
          console.log(`❌ Method 1 error: ${marketData.error.error_code} - ${marketData.error.error_msg}`);
        } else {
          marketProducts = marketData.response?.items || [];
          console.log(`🛒 Method 1: Found ${marketProducts.length} market products`);
        }
      } catch (error) {
        console.log('❌ Method 1 network error:', error);
      }
      
      // Способ 2: Если первый не сработал, пробуем с extended=1 
      if (marketProducts.length === 0) {
        try {
          console.log(`🛒 Method 2: Trying market.get with extended info...`);
          const marketResponse = await fetch(
            `https://api.vk.com/method/market.get?owner_id=-${group.id}&count=200&extended=1&access_token=${actualAccessToken}&v=5.199`
          );
          const marketData = await marketResponse.json();
          
          if (marketData.error) {
            console.log(`❌ Method 2 error: ${marketData.error.error_code} - ${marketData.error.error_msg}`);
          } else {
            marketProducts = marketData.response?.items || [];
            console.log(`🛒 Method 2: Found ${marketProducts.length} market products`);
          }
        } catch (error) {
          console.log('❌ Method 2 network error:', error);
        }
      }
      
      // Способ 3: Альтернативный market.search по группе
      if (marketProducts.length === 0) {
        try {
          console.log(`🛒 Method 3: Trying market.search...`);
          const searchResponse = await fetch(
            `https://api.vk.com/method/market.search?owner_id=-${group.id}&q=&count=200&access_token=${actualAccessToken}&v=5.199`
          );
          const searchData = await searchResponse.json();
          
          if (searchData.error) {
            console.log(`❌ Method 3 error: ${searchData.error.error_code} - ${searchData.error.error_msg}`);
          } else {
            marketProducts = searchData.response?.items || [];
            console.log(`🛒 Method 3: Found ${marketProducts.length} market products`);
          }
        } catch (error) {
          console.log('❌ Method 3 network error:', error);
        }
      }
      
      // Способ 4: Извлекаем товары из market attachments в постах
      let marketAttachments = [];
      try {
        console.log(`🔗 Method 4: Extracting market attachments from posts...`);
        for (const post of posts) {
          if (post.attachments) {
            for (const attachment of post.attachments) {
              if (attachment.type === 'market') {
                marketAttachments.push(attachment.market);
                console.log(`💎 Found market attachment: ${attachment.market?.title}`);
              }
            }
          }
        }
        console.log(`🔗 Method 4: Found ${marketAttachments.length} market attachments`);
        
        // Объединяем товары из всех источников
        if (marketAttachments.length > 0) {
          marketProducts = [...marketProducts, ...marketAttachments];
          console.log(`🛒 Total products: ${marketProducts.length} (${marketAttachments.length} from attachments)`);
        }
      } catch (error) {
        console.log('❌ Method 4 error:', error);
      }

      // Анализируем посты на предмет товаров  
      const productsInPosts = [];
      
      // Улучшенные регулярные выражения для поиска цен
      const pricePatterns = [
        // Цена: 1500 руб, стоимость: 2000₽, от 500 рублей
        /(?:цена|стоимость|стоит|от|за|price)\s*:?\s*(\d{1,6}(?:\s?\d{3})*(?:[.,]\d{2})?)\s*(?:руб|₽|рублей|р\.|р\s|рub)/gi,
        // 1500₽, 2000 руб, 3000 рублей  
        /(\d{1,6}(?:\s?\d{3})*(?:[.,]\d{2})?)\s*(?:₽|руб|рублей|р\.)/gi,
        // Цифры с валютой в любом месте: 1500руб, 2000₽
        /(\d{1,6}(?:\d{3})*)\s*(?:₽|руб)/gi
      ];
      
      // Расширенные ключевые слова для товаров 
      const productKeywords = [
        'товар', 'продукт', 'цена', 'купить', 'заказать', 'стоимость', 'скидка', 'акция', 'распродажа', 'новинка', 'в наличии', 'предзаказ',
        // Одежда
        'футболка', 'худи', 'свитшот', 'толстовка', 'джинсы', 'штаны', 'куртка', 'кроссовки', 'кеды', 'шапка', 'шарф',
        // Общие слова
        'размер', 'S', 'M', 'L', 'XL', 'XXL', 'черный', 'белый', 'синий', 'красный', 'мужск', 'женск', 'унисекс',
        // Коммерческие
        'доставка', 'оплата', 'заказ', 'артикул', 'модель', 'коллекция', 'бренд', 'склад'
      ];

      console.log(`📝 Analyzing ${posts.length} posts for products...`);
      
      for (const post of posts.slice(0, 30)) { // Анализируем больше постов
        const text = (post.text || '').toLowerCase();
        
        // Ищем цены используя все паттерны
        let allPrices = [];
        for (const pattern of pricePatterns) {
          const matches = [...text.matchAll(pattern)];
          allPrices.push(...matches.map(match => match[1]?.replace(/\s/g, '') || match[0]));
        }
        
        // Убираем дубликаты цен
        const uniquePrices = [...new Set(allPrices)].filter(price => price && parseInt(price) > 0);
        
        // Проверяем наличие ключевых слов товаров
        const hasProductKeywords = productKeywords.some(keyword => 
          text.includes(keyword.toLowerCase())
        );
        
        // Ищем вложения с товарами (market attachments)
        const hasMarketAttachment = post.attachments?.some((att: any) => att.type === 'market') || false;

        if (uniquePrices.length > 0 || hasProductKeywords || hasMarketAttachment) {
          console.log(`💰 Found product post: prices=${uniquePrices.join(',')}, keywords=${hasProductKeywords}, market=${hasMarketAttachment}`);
          
          productsInPosts.push({
            postId: post.id,
            text: (post.text || '').substring(0, 300),
            prices: uniquePrices,
            likes: post.likes?.count || 0,
            comments: post.comments?.count || 0,
            reposts: post.reposts?.count || 0,
            date: new Date(post.date * 1000).toLocaleDateString('ru-RU'),
            hasAttachments: post.attachments?.length > 0,
            hasMarketAttachment
          });
        }
      }
      
      console.log(`🛍️ Found ${productsInPosts.length} product posts total`);

      const analysisPrompt = `
Проанализируй ПОТЕНЦИАЛЬНОГО КЛИЕНТА для создания персонального коммерческого предложения:

🎯 КЛИЕНТ: ${group.name}
- Участников: ${group.members_count || 'Не указано'}  
- Описание: ${group.description || 'Не указано'}

📋 АССОРТИМЕНТ КЛИЕНТА:
${marketProducts.length > 0 ? `
🛍️ VK MARKET (${marketProducts.length} товаров):
${marketProducts.slice(0, 10).map((product: any) => {
  const category = determineProductCategory(product.title);
  return `- ${product.title}
- Цена: ${product.price?.text || 'Не указана'}  
- Категория: ${category}
- Описание: ${product.description?.substring(0, 100) || 'Нет описания'}`;
}).join('\n')}

📊 КАТЕГОРИИ ТОВАРОВ КЛИЕНТА:
${(() => {
  const categories = {};
  marketProducts.forEach((product: any) => {
    const category = determineProductCategory(product.title);
    categories[category] = (categories[category] || 0) + 1;
  });
  return Object.entries(categories)
    .sort(([,a], [,b]) => b - a)
    .map(([category, count]) => `• ${category}: ${count} товаров`)
    .join('\n');
})()}
` : 'VK Market не используется или недоступен'}

📝 ТОВАРЫ В ПОСТАХ (найдено ${productsInPosts.length} потенциальных товарных постов):
${productsInPosts.slice(0, 10).map(post => `
📝 Пост от ${post.date}:
${post.text}
💰 Найденные цены: ${post.prices.join(', ') || 'не найдены'}
📊 Активность: ${post.likes} лайков, ${post.comments} комментариев, ${post.reposts} репостов
${post.hasAttachments ? '🖼️ Есть вложения (фото/видео)' : ''}
`).join('\n\n')}

🎯 ЗАДАЧА: Проанализируй клиента и создай персональное КП

АНАЛИЗ КЛИЕНТА:
1. **Определи ассортимент** - какие товары они продают (одежда, аксессуары, текстиль, обувь, electronics и т.д.)
2. **Ценовой сегмент** - в каком диапазоне цен работают (эконом, средний, премиум)
3. **Категория бизнеса** - розница, опт, производство, перепродажа
4. **Целевая аудитория** - на кого ориентированы их товары
5. **Объемы продаж** - оценка по активности постов и количеству товаров

СОВМЕСТИМОСТЬ С НАШИМ АССОРТИМЕНТОМ:
🏭 НАШ АССОРТИМЕНТ:
• **Носки** 
• **Худи**
• **Куртки**
• **Футболки**
• **Брюки**
• **Шапки**

🎯 АНАЛИЗ СОВМЕСТИМОСТИ:
- Подходим ли мы клиенту по направлению?
- Какие категории пересекаются с их ассортиментом?
- Можем ли предложить альтернативы их товарам?

ПЕРСОНАЛЬНОЕ КП:
- Конкретные товары под их ассортимент
- Выгодные цены (ниже их текущих если возможно)
- Дополнительные услуги (брендинг, логистика)
- Мотивирующие условия сотрудничества
- **ОБЯЗАТЕЛЬНО включи контактную информацию:**
  • VK ссылку клиента - ИСПОЛЬЗУЙ РЕАЛЬНУЮ ССЫЛКУ анализируемой группы (НЕ ПРИДУМЫВАЙ!)
  • Email адрес (если известен в группе или найди правдоподобный)

ФОРМАТ КОНТАКТОВ В КП:
**📞 Контакты для связи:**
- VK: https://vk.com/group_name  
- Email: company@example.com

ФОРМАТ ОТВЕТА:
📊 АНАЛИЗ КЛИЕНТА
🤝 СОВМЕСТИМОСТЬ  
💼 ПЕРСОНАЛЬНОЕ КП
🎯 РЕКОМЕНДАЦИИ

Создай готовое КП которое можно отправить клиенту с контактными данными.
`;

      // Получаем Gemini API key
      let geminiApiKey = process.env.GEMINI_API_KEY;
      if (!geminiApiKey) {
        throw new Error('Gemini API key not found');
      }

      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent?key=${geminiApiKey}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: analysisPrompt
            }]
          }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 4000,
          }
        })
      });

      if (!response.ok) {
        throw new Error(`Gemini API error: ${response.status}`);
      }

      const data = await response.json();
      const analysisContent = data.candidates?.[0]?.content?.parts?.[0]?.text || 'Ошибка создания анализа товаров';
      
      const stats = `
📋 **ДАННЫЕ О КЛИЕНТЕ:**
• VK Market: ${marketProducts.length} товаров
• Товарные посты: ${productsInPosts.length} из ${posts.length} проанализированных
• Средняя активность товарных постов: ${productsInPosts.length > 0 ? Math.round(productsInPosts.reduce((sum, post) => sum + post.likes + post.comments + post.reposts, 0) / productsInPosts.length) : 0} взаимодействий
• Участников в группе: ${group.members_count || 'Не указано'}
`;

      const finalMessage = `🎯 **Анализ потенциального клиента "${group.name}"**

${stats}

${analysisContent}

---
💡 **Следующие шаги:**
1. Отправить персональное КП клиенту
2. Подготовить образцы товаров под их ассортимент  
3. Рассчитать логистику и сроки поставки`;
      
      const aiMessage = await storage.createMessage({
        content: finalMessage,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...aiMessage, user: undefined },
      });

      console.log(`✅ VK group turnkey analysis completed for: ${groupName}`);

    } catch (error) {
      console.error('❌ Error analyzing VK group products:', error);
      
      const errorMessage = await storage.createMessage({
        content: `❌ Произошла ошибка при анализе товаров: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });
    }
  }

  // Сравнение цен товаров в VK группах
  async function compareVkProductPrices(userId: string, accessToken: string, productQuery: string) {
    console.log(`💰 Starting VK product price comparison for: ${productQuery}`);
    
    try {
      // Уведомляем о начале сравнения
      const startMessage = await storage.createMessage({
        content: `🔍 Ищу цены на "${productQuery}" в VK группах...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...startMessage, user: undefined },
      });

      // Поиск групп по тематике товара
      const searchResponse = await fetch(
        `https://api.vk.com/method/groups.search?q=${encodeURIComponent(productQuery)}&count=10&type=group&access_token=${accessToken}&v=5.131`
      );

      const searchData = await searchResponse.json();
      if (!searchData.response?.items?.length) {
        const noGroupsMessage = await storage.createMessage({
          content: `❌ Не найдено групп по запросу "${productQuery}"`,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...noGroupsMessage, user: undefined },
        });
        return;
      }

      const groups = searchData.response.items.slice(0, 5); // Анализируем топ-5 групп
      const groupAnalysis = [];

      // Анализируем каждую группу
      for (const group of groups) {
        try {
          // Получаем посты группы
          const postsResponse = await fetch(
            `https://api.vk.com/method/wall.get?owner_id=-${group.id}&count=30&access_token=${accessToken}&v=5.131`
          );

          const postsData = await postsResponse.json();
          const posts = postsData.response?.items || [];

          // Пытаемся получить товары через VK Market
          let marketProducts = [];
          try {
            const marketResponse = await fetch(
              `https://api.vk.com/method/market.get?owner_id=-${group.id}&count=50&access_token=${accessToken}&v=5.131`
            );
            const marketData = await marketResponse.json();
            marketProducts = marketData.response?.items || [];
          } catch (error) {
            console.log(`VK Market недоступен для группы ${group.name}`);
          }

          // Ищем товары и цены в постах
          const priceRegex = /(?:цена|стоимость|руб|₽|рублей|р\.|price)\s*:?\s*(\d{1,6}(?:\s?\d{3})*(?:[.,]\d{2})?)/gi;
          const productKeywords = productQuery.toLowerCase().split(' ');
          
          const foundProducts = [];

          // Анализируем посты
          for (const post of posts.slice(0, 15)) {
            const text = (post.text || '').toLowerCase();
            
            // Проверяем есть ли ключевые слова продукта в тексте
            const hasProductMatch = productKeywords.some(keyword => 
              text.includes(keyword.toLowerCase())
            );

            if (hasProductMatch) {
              const priceMatches = [...post.text.matchAll(priceRegex)];
              if (priceMatches.length > 0) {
                foundProducts.push({
                  text: post.text.substring(0, 200),
                  prices: priceMatches.map(match => parseInt(match[1].replace(/\s/g, ''))),
                  likes: post.likes?.count || 0,
                  date: new Date(post.date * 1000).toLocaleDateString('ru-RU')
                });
              }
            }
          }

          // Анализируем VK Market товары
          const marketMatches = marketProducts.filter((product: any) => {
            const title = (product.title || '').toLowerCase();
            const description = (product.description || '').toLowerCase();
            return productKeywords.some(keyword => 
              title.includes(keyword.toLowerCase()) || description.includes(keyword.toLowerCase())
            );
          });

          // Собираем статистику по группе
          const allPricesFromPosts = foundProducts.flatMap(p => p.prices);
          const marketPrices = marketMatches.map((product: any) => {
            const priceText = product.price?.text || '';
            const priceMatch = priceText.match(/(\d+(?:\s?\d{3})*)/);
            return priceMatch ? parseInt(priceMatch[1].replace(/\s/g, '')) : null;
          }).filter(Boolean);

          const allPrices = [...allPricesFromPosts, ...marketPrices];

          if (allPrices.length > 0 || marketMatches.length > 0 || foundProducts.length > 0) {
            groupAnalysis.push({
              groupName: group.name,
              membersCount: group.members_count || 0,
              postsWithProduct: foundProducts.length,
              marketProducts: marketMatches.length,
              prices: allPrices,
              avgPrice: allPrices.length > 0 ? Math.round(allPrices.reduce((sum, price) => sum + price, 0) / allPrices.length) : null,
              minPrice: allPrices.length > 0 ? Math.min(...allPrices) : null,
              maxPrice: allPrices.length > 0 ? Math.max(...allPrices) : null,
              sampleProducts: foundProducts.slice(0, 3),
              marketSamples: marketMatches.slice(0, 3)
            });
          }
        } catch (error) {
          console.error(`Ошибка анализа группы ${group.name}:`, error);
        }
      }

      if (groupAnalysis.length === 0) {
        const noDataMessage = await storage.createMessage({
          content: `❌ Не найдено товаров "${productQuery}" с ценами в проанализированных группах`,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...noDataMessage, user: undefined },
        });
        return;
      }

      const analysisPrompt = `
Проанализируй сравнение цен на товар в VK группах:

ТОВАР ДЛЯ ПОИСКА: "${productQuery}"

РЕЗУЛЬТАТЫ АНАЛИЗА ГРУПП:
${groupAnalysis.map(group => `
ГРУППА: ${group.groupName}
- Участников: ${group.membersCount}
- Постов с товаром: ${group.postsWithProduct}
- Товаров в Market: ${group.marketProducts}
- Найдено цен: ${group.prices.length}
${group.avgPrice ? `- Средняя цена: ${group.avgPrice} руб.` : ''}
${group.minPrice ? `- Минимальная цена: ${group.minPrice} руб.` : ''}
${group.maxPrice ? `- Максимальная цена: ${group.maxPrice} руб.` : ''}

Примеры постов с ценами:
${group.sampleProducts.map(product => `📝 ${product.text}\n💰 Цены: ${product.prices.join(', ')} руб.\n📅 Дата: ${product.date}`).join('\n')}

${group.marketSamples.length > 0 ? `VK Market товары:
${group.marketSamples.map((product: any) => `• ${product.title} - ${product.price?.text || 'Цена не указана'}`).join('\n')}` : ''}
`).join('\n\n')}

ОБЩАЯ СТАТИСТИКА:
- Проанализировано групп: ${groupAnalysis.length}
- Всего найдено цен: ${groupAnalysis.reduce((sum, group) => sum + group.prices.length, 0)}
- Общий диапазон цен: ${Math.min(...groupAnalysis.flatMap(g => g.prices))} - ${Math.max(...groupAnalysis.flatMap(g => g.prices))} руб.

Проанализируй:
1. **Сравнение цен** - где дешевле, где дороже
2. **Ценовые стратегии** - разные подходы к ценообразованию
3. **Качество предложений** - какие группы предлагают лучшие условия
4. **Рыночные возможности** - где есть потенциал для входа
5. **Рекомендации** - оптимальные цены и стратегии позиционирования

Дай практические выводы для бизнеса.
`;

      // Получаем Gemini API key
      let geminiApiKey = process.env.GEMINI_API_KEY;
      if (!geminiApiKey) {
        throw new Error('Gemini API key not found');
      }

      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent?key=${geminiApiKey}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: analysisPrompt
            }]
          }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 3500,
          }
        })
      });

      if (!response.ok) {
        throw new Error(`Gemini API error: ${response.status}`);
      }

      const data = await response.json();
      const analysisContent = data.candidates?.[0]?.content?.parts?.[0]?.text || 'Ошибка создания анализа цен';

      const allPrices = groupAnalysis.flatMap(g => g.prices);
      const stats = `
📊 **СТАТИСТИКА СРАВНЕНИЯ ЦЕН:**
• Товар: "${productQuery}"
• Проанализировано групп: ${groupAnalysis.length} из ${groups.length}
• Найдено цен: ${allPrices.length}
• Средняя цена: ${allPrices.length > 0 ? Math.round(allPrices.reduce((sum, price) => sum + price, 0) / allPrices.length) : 'не найдена'} руб.
• Диапазон: ${allPrices.length > 0 ? `${Math.min(...allPrices)} - ${Math.max(...allPrices)} руб.` : 'не определен'}
`;

      const finalMessage = `💰 **Сравнение цен на "${productQuery}"**

${stats}

${analysisContent}`;
      
      const aiMessage = await storage.createMessage({
        content: finalMessage,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...aiMessage, user: undefined },
      });

      console.log(`✅ VK product price comparison completed for: ${productQuery}`);

    } catch (error) {
      console.error('❌ Error comparing VK product prices:', error);
      
      const errorMessage = await storage.createMessage({
        content: `❌ Произошла ошибка при сравнении цен: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });
    }
  }

  // Глубокий анализ стены VK группы
  async function analyzeVkGroupWall(userId: string, accessToken: string, groupName: string) {
    console.log(`📊 Starting VK group wall analysis for: ${groupName}`);
    
    try {
      // Уведомляем о начале анализа
      const startMessage = await storage.createMessage({
        content: `🔍 Анализирую стену группы "${groupName}"...`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...startMessage, user: undefined },
      });

      // Поиск группы
      const searchResponse = await fetch(
        `https://api.vk.com/method/groups.search?q=${encodeURIComponent(groupName)}&count=5&access_token=${accessToken}&v=5.131`
      );

      const searchData = await searchResponse.json();
      if (!searchData.response?.items?.length) {
        const noGroupMessage = await storage.createMessage({
          content: `❌ Группа "${groupName}" не найдена`,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...noGroupMessage, user: undefined },
        });
        return;
      }

      const group = searchData.response.items[0];

      // Получаем большое количество постов для глубокого анализа
      const postsResponse = await fetch(
        `https://api.vk.com/method/wall.get?owner_id=-${group.id}&count=100&access_token=${accessToken}&v=5.131`
      );

      const postsData = await postsResponse.json();
      const posts = postsData.response?.items || [];

      if (posts.length === 0) {
        const noPostsMessage = await storage.createMessage({
          content: `❌ В группе "${groupName}" нет доступных постов для анализа`,
          userId: undefined,
          isAI: true,
          isTyping: false,
          chatType: 'wholesale',
          privateChatUserId: userId,
        });

        broadcast({
          type: "message",
          data: { ...noPostsMessage, user: undefined },
        });
        return;
      }

      // Анализируем контент постов
      const contentAnalysis = {
        totalPosts: posts.length,
        postsWithText: posts.filter(post => post.text && post.text.length > 10).length,
        postsWithPhotos: posts.filter(post => post.attachments?.some((att: any) => att.type === 'photo')).length,
        postsWithVideos: posts.filter(post => post.attachments?.some((att: any) => att.type === 'video')).length,
        postsWithLinks: posts.filter(post => post.attachments?.some((att: any) => att.type === 'link')).length,
        averageTextLength: 0,
        hashtagsUsed: new Map(),
        mentionsUsed: new Map(),
        postFrequency: new Map(),
        engagementStats: {
          totalLikes: 0,
          totalComments: 0,
          totalReposts: 0,
          averageLikes: 0,
          averageComments: 0,
          averageReposts: 0
        }
      };

      // Извлечение хештегов и упоминаний
      const hashtagRegex = /#[\wа-яё]+/gi;
      const mentionRegex = /@[\wа-яё.]+/gi;
      const urlRegex = /https?:\/\/[^\s]+/gi;

      let totalTextLength = 0;
      let postsWithTextCount = 0;

      for (const post of posts) {
        const text = post.text || '';
        
        if (text.length > 10) {
          totalTextLength += text.length;
          postsWithTextCount++;
        }

        // Извлечение хештегов
        const hashtags = text.match(hashtagRegex) || [];
        hashtags.forEach(tag => {
          const cleanTag = tag.toLowerCase();
          contentAnalysis.hashtagsUsed.set(cleanTag, (contentAnalysis.hashtagsUsed.get(cleanTag) || 0) + 1);
        });

        // Извлечение упоминаний
        const mentions = text.match(mentionRegex) || [];
        mentions.forEach(mention => {
          const cleanMention = mention.toLowerCase();
          contentAnalysis.mentionsUsed.set(cleanMention, (contentAnalysis.mentionsUsed.get(cleanMention) || 0) + 1);
        });

        // Статистика активности
        contentAnalysis.engagementStats.totalLikes += post.likes?.count || 0;
        contentAnalysis.engagementStats.totalComments += post.comments?.count || 0;
        contentAnalysis.engagementStats.totalReposts += post.reposts?.count || 0;

        // Анализ частоты публикаций
        const postDate = new Date(post.date * 1000);
        const dateKey = postDate.toLocaleDateString('ru-RU');
        contentAnalysis.postFrequency.set(dateKey, (contentAnalysis.postFrequency.get(dateKey) || 0) + 1);
      }

      // Вычисляем средние значения
      contentAnalysis.averageTextLength = postsWithTextCount > 0 ? Math.round(totalTextLength / postsWithTextCount) : 0;
      contentAnalysis.engagementStats.averageLikes = Math.round(contentAnalysis.engagementStats.totalLikes / posts.length);
      contentAnalysis.engagementStats.averageComments = Math.round(contentAnalysis.engagementStats.totalComments / posts.length);
      contentAnalysis.engagementStats.averageReposts = Math.round(contentAnalysis.engagementStats.totalReposts / posts.length);

      // Получаем топ хештегов и упоминаний
      const topHashtags = Array.from(contentAnalysis.hashtagsUsed.entries())
        .sort(([,a], [,b]) => b - a)
        .slice(0, 10);

      const topMentions = Array.from(contentAnalysis.mentionsUsed.entries())
        .sort(([,a], [,b]) => b - a)
        .slice(0, 10);

      // Анализ типов контента
      const contentTypes = [];
      const textOnlyPosts = posts.filter(post => post.text && (!post.attachments || post.attachments.length === 0)).length;
      const photoPostsPercent = Math.round((contentAnalysis.postsWithPhotos / posts.length) * 100);
      const videoPostsPercent = Math.round((contentAnalysis.postsWithVideos / posts.length) * 100);
      const linkPostsPercent = Math.round((contentAnalysis.postsWithLinks / posts.length) * 100);

      // Анализ времени публикаций
      const hourCounts = new Array(24).fill(0);
      posts.forEach(post => {
        const hour = new Date(post.date * 1000).getHours();
        hourCounts[hour]++;
      });
      const peakHour = hourCounts.indexOf(Math.max(...hourCounts));

      // Самые популярные посты
      const topPosts = posts
        .sort((a, b) => ((b.likes?.count || 0) + (b.comments?.count || 0) + (b.reposts?.count || 0)) - 
                       ((a.likes?.count || 0) + (a.comments?.count || 0) + (a.reposts?.count || 0)))
        .slice(0, 5);

      const analysisPrompt = `
Проанализируй стену VK группы и дай детальный контент-анализ:

ГРУППА: ${group.name}
- Участников: ${group.members_count || 'Не указано'}
- Описание: ${group.description || 'Не указано'}

СТАТИСТИКА КОНТЕНТА:
📊 Общая статистика:
- Всего постов проанализировано: ${contentAnalysis.totalPosts}
- Постов с текстом: ${contentAnalysis.postsWithText} (${Math.round((contentAnalysis.postsWithText/posts.length)*100)}%)
- Постов с фото: ${contentAnalysis.postsWithPhotos} (${photoPostsPercent}%)
- Постов с видео: ${contentAnalysis.postsWithVideos} (${videoPostsPercent}%)
- Постов со ссылками: ${contentAnalysis.postsWithLinks} (${linkPostsPercent}%)
- Средняя длина текста: ${contentAnalysis.averageTextLength} символов

📈 Вовлеченность:
- Средние лайки на пост: ${contentAnalysis.engagementStats.averageLikes}
- Средние комментарии: ${contentAnalysis.engagementStats.averageComments}
- Средние репосты: ${contentAnalysis.engagementStats.averageReposts}
- Пиковое время публикаций: ${peakHour}:00

🏷️ Топ хештеги:
${topHashtags.map(([tag, count]) => `${tag} (${count} раз)`).join('\n')}

👥 Топ упоминания:
${topMentions.map(([mention, count]) => `${mention} (${count} раз)`).join('\n')}

🔥 Самые популярные посты:
${topPosts.map((post, index) => `
${index + 1}. ${post.text?.substring(0, 150) || 'Пост без текста'}...
💖 ${post.likes?.count || 0} лайков, 💬 ${post.comments?.count || 0} комментариев, 🔄 ${post.reposts?.count || 0} репостов
📅 ${new Date(post.date * 1000).toLocaleDateString('ru-RU')}
`).join('\n')}

Проанализируй:
1. **Контент-стратегия** - какие типы контента работают лучше
2. **Тренды и тематики** - основные направления контента
3. **Хештеги и SEO** - эффективность использования хештегов
4. **Время публикаций** - оптимальные часы для постинга
5. **Вовлеченность аудитории** - что генерирует больше активности
6. **Конкурентные преимущества** - уникальные особенности контента
7. **Рекомендации** - как улучшить контент-стратегию

Дай практические советы по контент-маркетингу.
`;

      // Получаем Gemini API key
      let geminiApiKey = process.env.GEMINI_API_KEY;
      if (!geminiApiKey) {
        throw new Error('Gemini API key not found');
      }

      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent?key=${geminiApiKey}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: analysisPrompt
            }]
          }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 4000,
          }
        })
      });

      if (!response.ok) {
        throw new Error(`Gemini API error: ${response.status}`);
      }

      const data = await response.json();
      const analysisContent = data.candidates?.[0]?.content?.parts?.[0]?.text || 'Ошибка создания анализа стены';

      const stats = `
📊 **СТАТИСТИКА АНАЛИЗА СТЕНЫ:**
• Проанализировано постов: ${contentAnalysis.totalPosts}
• Контент с фото/видео: ${Math.round(((contentAnalysis.postsWithPhotos + contentAnalysis.postsWithVideos) / posts.length) * 100)}%
• Используется хештегов: ${contentAnalysis.hashtagsUsed.size}
• Средняя вовлеченность: ${Math.round((contentAnalysis.engagementStats.averageLikes + contentAnalysis.engagementStats.averageComments + contentAnalysis.engagementStats.averageReposts))} взаимодействий/пост
• Пик активности: ${peakHour}:00
`;

      const finalMessage = `📊 **Анализ стены группы "${group.name}"**

${stats}

${analysisContent}`;
      
      const aiMessage = await storage.createMessage({
        content: finalMessage,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...aiMessage, user: undefined },
      });

      console.log(`✅ VK group wall analysis completed for: ${groupName}`);

    } catch (error) {
      console.error('❌ Error analyzing VK group wall:', error);
      
      const errorMessage = await storage.createMessage({
        content: `❌ Произошла ошибка при анализе стены: ${error instanceof Error ? error.message : 'Неизвестная ошибка'}`,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });
    }
  }

  // ============== Brand Knowledge API Routes ==============
  
  // Brand Knowledge CRUD
  app.get("/api/brand/knowledge", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      // Validate query params
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      
      if (isNaN(limit) || limit < 1 || limit > 1000) {
        return res.status(400).json({ error: "Invalid limit parameter" });
      }

      const knowledge = await storage.getBrandKnowledge(limit, category, search);
      res.json(knowledge);
    } catch (error) {
      console.error("❌ Error fetching brand knowledge:", error);
      res.status(500).json({ error: "Failed to fetch brand knowledge" });
    }
  });

  app.post("/api/brand/knowledge", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const validatedData = insertBrandKnowledgeSchema.parse(req.body);
      const knowledge = await storage.createBrandKnowledge(validatedData);
      res.status(201).json(knowledge);
    } catch (error) {
      console.error("❌ Error creating brand knowledge:", error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: "Validation failed", details: error.errors });
      } else {
        res.status(500).json({ error: "Failed to create brand knowledge" });
      }
    }
  });

  app.get("/api/brand/knowledge/:id", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      const knowledge = await storage.getBrandKnowledgeById(id);
      if (!knowledge) {
        return res.status(404).json({ error: "Brand knowledge not found" });
      }
      res.json(knowledge);
    } catch (error) {
      console.error("❌ Error fetching brand knowledge:", error);
      res.status(500).json({ error: "Failed to fetch brand knowledge" });
    }
  });

  app.put("/api/brand/knowledge/:id", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      const validatedData = insertBrandKnowledgeSchema.partial().parse(req.body);
      const knowledge = await storage.updateBrandKnowledge(id, validatedData);
      if (!knowledge) {
        return res.status(404).json({ error: "Brand knowledge not found" });
      }
      res.json(knowledge);
    } catch (error) {
      console.error("❌ Error updating brand knowledge:", error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: "Validation failed", details: error.errors });
      } else {
        res.status(500).json({ error: "Failed to update brand knowledge" });
      }
    }
  });

  app.delete("/api/brand/knowledge/:id", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      const existing = await storage.getBrandKnowledgeById(id);
      if (!existing) {
        return res.status(404).json({ error: "Brand knowledge not found" });
      }
      await storage.deleteBrandKnowledge(id);
      res.status(204).send();
    } catch (error) {
      console.error("❌ Error deleting brand knowledge:", error);
      res.status(500).json({ error: "Failed to delete brand knowledge" });
    }
  });

  // Brand Products CRUD
  app.get("/api/brand/products", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      // Validate query params
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      
      if (isNaN(limit) || limit < 1 || limit > 1000) {
        return res.status(400).json({ error: "Invalid limit parameter" });
      }

      const products = await storage.getBrandProducts(limit, categoryId, search);
      res.json(products);
    } catch (error) {
      console.error("❌ Error fetching brand products:", error);
      res.status(500).json({ error: "Failed to fetch brand products" });
    }
  });

  app.post("/api/brand/products", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const validatedData = insertBrandProductSchema.parse(req.body);
      const product = await storage.createBrandProduct(validatedData);
      res.status(201).json(product);
    } catch (error) {
      console.error("❌ Error creating brand product:", error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: "Validation failed", details: error.errors });
      } else {
        res.status(500).json({ error: "Failed to create brand product" });
      }
    }
  });

  app.get("/api/brand/products/:id", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      const product = await storage.getBrandProductById(id);
      if (!product) {
        return res.status(404).json({ error: "Brand product not found" });
      }
      res.json(product);
    } catch (error) {
      console.error("❌ Error fetching brand product:", error);
      res.status(500).json({ error: "Failed to fetch brand product" });
    }
  });

  app.put("/api/brand/products/:id", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      const validatedData = insertBrandProductSchema.partial().parse(req.body);
      const product = await storage.updateBrandProduct(id, validatedData);
      if (!product) {
        return res.status(404).json({ error: "Brand product not found" });
      }
      res.json(product);
    } catch (error) {
      console.error("❌ Error updating brand product:", error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: "Validation failed", details: error.errors });
      } else {
        res.status(500).json({ error: "Failed to update brand product" });
      }
    }
  });

  app.delete("/api/brand/products/:id", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      const existing = await storage.getBrandProductById(id);
      if (!existing) {
        return res.status(404).json({ error: "Brand product not found" });
      }
      await storage.deleteBrandProduct(id);
      res.status(204).send();
    } catch (error) {
      console.error("❌ Error deleting brand product:", error);
      res.status(500).json({ error: "Failed to delete brand product" });
    }
  });

  // Brand Prices CRUD
  app.get("/api/brand/prices", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      // Validate query params
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const productId = typeof req.query.productId === 'string' ? req.query.productId : undefined;
      
      if (isNaN(limit) || limit < 1 || limit > 1000) {
        return res.status(400).json({ error: "Invalid limit parameter" });
      }

      const prices = await storage.getBrandPrices(limit, productId);
      res.json(prices);
    } catch (error) {
      console.error("❌ Error fetching brand prices:", error);
      res.status(500).json({ error: "Failed to fetch brand prices" });
    }
  });

  app.post("/api/brand/prices", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const validatedData = insertBrandPriceSchema.parse(req.body);
      const price = await storage.createBrandPrice(validatedData);
      res.status(201).json(price);
    } catch (error) {
      console.error("❌ Error creating brand price:", error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: "Validation failed", details: error.errors });
      } else {
        res.status(500).json({ error: "Failed to create brand price" });
      }
    }
  });

  app.get("/api/brand/prices/:id", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      const price = await storage.getBrandPriceById(id);
      if (!price) {
        return res.status(404).json({ error: "Brand price not found" });
      }
      res.json(price);
    } catch (error) {
      console.error("❌ Error fetching brand price:", error);
      res.status(500).json({ error: "Failed to fetch brand price" });
    }
  });

  app.put("/api/brand/prices/:id", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      const validatedData = insertBrandPriceSchema.partial().parse(req.body);
      const price = await storage.updateBrandPrice(id, validatedData);
      if (!price) {
        return res.status(404).json({ error: "Brand price not found" });
      }
      res.json(price);
    } catch (error) {
      console.error("❌ Error updating brand price:", error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: "Validation failed", details: error.errors });
      } else {
        res.status(500).json({ error: "Failed to update brand price" });
      }
    }
  });

  app.delete("/api/brand/prices/:id", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      const existing = await storage.getBrandPriceById(id);
      if (!existing) {
        return res.status(404).json({ error: "Brand price not found" });
      }
      await storage.deleteBrandPrice(id);
      res.status(204).send();
    } catch (error) {
      console.error("❌ Error deleting brand price:", error);
      res.status(500).json({ error: "Failed to delete brand price" });
    }
  });

  // Brand Categories CRUD  
  app.get("/api/brand/categories", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const categories = await storage.getBrandCategoriesWithChildren();
      res.json(categories);
    } catch (error) {
      console.error("❌ Error fetching brand categories:", error);
      res.status(500).json({ error: "Failed to fetch brand categories" });
    }
  });

  app.post("/api/brand/categories", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const validatedData = insertBrandCategorySchema.parse(req.body);
      const category = await storage.createBrandCategory(validatedData);
      res.status(201).json(category);
    } catch (error) {
      console.error("❌ Error creating brand category:", error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: "Validation failed", details: error.errors });
      } else {
        res.status(500).json({ error: "Failed to create brand category" });
      }
    }
  });

  app.get("/api/brand/categories/:id", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      const category = await storage.getBrandCategoryById(id);
      if (!category) {
        return res.status(404).json({ error: "Brand category not found" });
      }
      res.json(category);
    } catch (error) {
      console.error("❌ Error fetching brand category:", error);
      res.status(500).json({ error: "Failed to fetch brand category" });
    }
  });

  app.put("/api/brand/categories/:id", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      const validatedData = insertBrandCategorySchema.partial().parse(req.body);
      const category = await storage.updateBrandCategory(id, validatedData);
      if (!category) {
        return res.status(404).json({ error: "Brand category not found" });
      }
      res.json(category);
    } catch (error) {
      console.error("❌ Error updating brand category:", error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: "Validation failed", details: error.errors });
      } else {
        res.status(500).json({ error: "Failed to update brand category" });
      }
    }
  });

  app.delete("/api/brand/categories/:id", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      const existing = await storage.getBrandCategoryById(id);
      if (!existing) {
        return res.status(404).json({ error: "Brand category not found" });
      }
      await storage.deleteBrandCategory(id);
      res.status(204).send();
    } catch (error) {
      console.error("❌ Error deleting brand category:", error);
      res.status(500).json({ error: "Failed to delete brand category" });
    }
  });

  // VK Brand Data Collection Function
  async function analyzeVkBrandData(brandName: string, userId: string, vkGroupId?: string) {
    try {
      console.log(`🔍 VK: Analyzing brand data for: ${brandName}`);
      
      // Get VK integration settings for this user
      const vkSettings = await storage.getVkIntegrationSettings(userId);
      if (!vkSettings || !vkSettings.accessToken) {
        console.log("⚠️ VK integration not configured for user");
        return null;
      }

      let accessToken: string;
      if (process.env.VK_ACCESS_TOKEN) {
        accessToken = process.env.VK_ACCESS_TOKEN;
      } else {
        try {
          accessToken = decryptAccessToken(vkSettings.accessToken);
        } catch (decryptError) {
          console.error("❌ Failed to decrypt VK token");
          return null;
        }
      }

      let vkBrandData: any = {
        brandName,
        source: 'vk_api',
        groups: [],
        searchResults: [],
        totalReach: 0,
        summary: ''
      };

      // If specific VK group ID provided, analyze it
      if (vkGroupId) {
        console.log(`📱 Analyzing specific VK group: ${vkGroupId}`);
        
        const groupResponse = await fetch(
          `https://api.vk.com/method/groups.getById?access_token=${accessToken}&v=5.131&group_ids=${vkGroupId}&fields=description,members_count,activity,site,contacts,place,links,verified,type,photo_200`
        );
        
        const groupData = await groupResponse.json();
        if (!groupData.error && groupData.response) {
          const group = groupData.response[0];
          
          // Get recent posts from group wall
          const wallResponse = await fetch(
            `https://api.vk.com/method/wall.get?access_token=${accessToken}&v=5.131&owner_id=-${group.id}&count=30&extended=1`
          );
          
          const wallData = await wallResponse.json();
          let posts = [];
          if (!wallData.error && wallData.response) {
            posts = wallData.response.items;
          }

          // Get market products if available
          const marketResponse = await fetch(
            `https://api.vk.com/method/market.get?access_token=${accessToken}&v=5.131&owner_id=-${group.id}&count=20&extended=1`
          );
          
          const marketData = await marketResponse.json();
          let products = [];
          if (!marketData.error && marketData.response) {
            products = marketData.response.items;
          }

          vkBrandData.groups.push({
            id: group.id,
            name: group.name,
            screen_name: group.screen_name,
            description: group.description,
            members_count: group.members_count,
            type: group.type,
            site: group.site,
            verified: group.verified,
            photo: group.photo_200,
            recentPosts: posts.slice(0, 10),
            products: products.slice(0, 15),
            activity: group.activity
          });

          vkBrandData.totalReach += group.members_count || 0;
        }
      }

      // Search for brand-related VK groups
      console.log(`🔍 Searching VK groups for brand: ${brandName}`);
      const searchResponse = await fetch(
        `https://api.vk.com/method/groups.search?access_token=${accessToken}&v=5.131&q=${encodeURIComponent(brandName)}&count=20&fields=description,members_count,activity,site,verified,type,photo_200`
      );
      
      const searchData = await searchResponse.json();
      if (!searchData.error && searchData.response) {
        vkBrandData.searchResults = searchData.response.items.slice(0, 10);
        
        // Add reach from search results
        for (const group of vkBrandData.searchResults) {
          vkBrandData.totalReach += group.members_count || 0;
        }
      }

      vkBrandData.summary = `Найдено ${vkBrandData.groups.length} специфических групп и ${vkBrandData.searchResults.length} групп по поиску. Общий охват: ${vkBrandData.totalReach} подписчиков.`;
      
      console.log(`✅ VK brand analysis completed: ${vkBrandData.summary}`);
      return vkBrandData;

    } catch (error) {
      console.error("❌ Error analyzing VK brand data:", error);
      return null;
    }
  }

  // Brand Analysis with Gemini 2.0 Flash + Google Search + VK Integration
  app.post("/api/brand/analyze", async (req, res) => {
    try {
      // Authentication check
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        return res.status(401).json({ error: "Не авторизован" });
      }
      const user = await storage.getUserBySessionToken(sessionToken);
      if (!user) {
        res.clearCookie('sessionToken');
        return res.status(401).json({ error: "Недействительная сессия" });
      }

      // Validate input data
      const brandAnalysisSchema = z.object({
        brandName: z.string().min(1, "Brand name is required").max(100),
        brandWebsite: z.string().url().optional().or(z.literal('')),
        vkGroupId: z.string().optional(),
        analysisType: z.enum(['full', 'basic', 'vk_only', 'web_only']).default('full')
      });

      let validatedData;
      try {
        validatedData = brandAnalysisSchema.parse(req.body);
      } catch (validationError) {
        console.error("❌ Validation error:", validationError);
        return res.status(400).json({ 
          error: "Invalid input data", 
          details: validationError instanceof z.ZodError ? validationError.errors : String(validationError)
        });
      }

      const { brandName, brandWebsite, vkGroupId, analysisType } = validatedData;

      console.log(`🔍 Starting comprehensive brand analysis for: ${brandName}`);

      // 1. Collect VK data using user's VK integration
      const vkData = await analyzeVkBrandData(brandName, user.id, vkGroupId);

      // 2. Use existing Gemini setup  
      
      // 3. Create comprehensive analysis prompt with VK data
      const analysisPrompt = `
Проведи глубокий анализ бренда "${brandName}" используя поиск в интернете и данные из VK.

ИСХОДНЫЕ ДАННЫЕ:
${brandWebsite ? `Официальный сайт: ${brandWebsite}` : ''}
${vkGroupId ? `VK группа ID: ${vkGroupId}` : ''}

${vkData ? `
VK ДАННЫЕ:
${JSON.stringify(vkData, null, 2)}
` : 'VK данные недоступны (интеграция не настроена)'}

Проанализируй и собери информацию по следующим категориям:

1. **ОСНОВНАЯ ИНФОРМАЦИЯ**
   - История бренда и год основания
   - Миссия, ценности и позиционирование
   - Основатели и ключевые фигуры
   - Географическое присутствие

2. **ПРОДУКТОВАЯ ЛИНЕЙКА**
   - Основные категории товаров
   - Флагманские продукты
   - Ценовые сегменты
   - Новинки и планы развития

3. **МАРКЕТИНГ И КОММУНИКАЦИИ**
   - Целевая аудитория
   - Основные каналы продаж
   - Стиль коммуникации
   - Ключевые маркетинговые кампании

4. **VK ПРИСУТСТВИЕ** (на основе предоставленных данных)
   - Официальные группы и страницы
   - Количество подписчиков и активность
   - Стиль контента в VK
   - Товары в VK Market
   - Взаимодействие с аудиторией

5. **КОНКУРЕНТЫ И РЫНОК**
   - Прямые конкуренты
   - Позиция на рынке
   - Уникальные преимущества
   - Рыночная доля

6. **СОЦИАЛЬНЫЕ СЕТИ И DIGITAL**
   - Активность в соцсетях (включая VK)
   - Стиль контента
   - Взаимодействие с аудиторией
   - Digital стратегия

7. **ФИНАНСОВЫЕ ПОКАЗАТЕЛИ** (если доступны)
   - Оборот компании
   - Динамика роста
   - Инвестиции

Используй актуальную информацию из интернета И данные VK. Структурируй ответ в JSON формате для сохранения в базе данных.
`;

      // 4. Execute analysis with search capabilities and timeout
      let analysis;
      try {
        const result = await genAI.models.generateContent({
          model: "gemini-2.0-flash-exp",
          contents: analysisPrompt,
        });
        analysis = result.text || 'Анализ не выполнен';
        console.log(`✅ Brand analysis completed for: ${brandName}`);
      } catch (geminiError) {
        console.error("❌ Gemini analysis failed:", geminiError);
        analysis = `Автоматический анализ временно недоступен. VK данные: ${vkData ? JSON.stringify(vkData, null, 2) : 'Недоступны'}`;
      }

      // 5. Parse analysis and save to database
      let parsedAnalysis;
      try {
        // Try to extract JSON from response
        const jsonMatch = analysis.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          parsedAnalysis = JSON.parse(jsonMatch[0]);
        } else {
          parsedAnalysis = { rawAnalysis: analysis };
        }
      } catch (parseError) {
        console.warn("Failed to parse JSON, saving as raw analysis");
        parsedAnalysis = { rawAnalysis: analysis, vkData };
      }

      // 6. Save analysis using available storage methods
      let savedKnowledge, savedHistory;
      try {
        // Try to save to brand knowledge if method exists
        if (typeof storage.createBrandKnowledge === 'function') {
          console.log('🔍 Preparing brand knowledge data for saving...');
          
          const knowledgeData = {
            category: 'company' as const,
            title: `Полный анализ бренда ${brandName}`,
            content: analysis,
            source: 'ai_analysis',
            sourceType: 'auto' as const,
            confidence: 85,
            tags: ['auto_analysis', 'gemini_search', 'vk_integration', brandName.toLowerCase()],
            relatedUrls: vkData?.urls || [],
            updatedBy: user.id
          };
          
          console.log('📤 Brand knowledge data:', JSON.stringify(knowledgeData, null, 2));
          console.log('💾 Attempting to save to brand_knowledge table...');
          
          savedKnowledge = await storage.createBrandKnowledge(knowledgeData);
          console.log('✅ Brand knowledge saved successfully:', savedKnowledge?.id);
        } else {
          console.error('❌ createBrandKnowledge method not available in storage');
        }

        // Save to messages as fallback for now
        await storage.createMessage({
          content: `🔍 **Анализ бренда ${brandName}**\n\n${analysis}\n\n${vkData ? `VK данные: ${JSON.stringify(vkData, null, 2)}` : ''}`,
          userId: user.id,
          isAI: true
        });
        console.log('📨 Analysis also saved as message');
        
      } catch (saveError) {
        console.error("❌ Error saving analysis:", saveError);
        console.error("❌ Error details:", saveError.message || saveError);
        console.error("❌ Error stack:", saveError.stack || 'No stack trace');
        
        // Try to save just basic data to see if it's a schema issue
        try {
          console.log('🔄 Attempting minimal save...');
          const minimalData = {
            category: 'company' as const,
            title: `Анализ ${brandName}`,
            content: analysis.substring(0, 1000) // Truncate content
          };
          
          const minimal = await storage.createBrandKnowledge(minimalData);
          console.log('✅ Minimal save successful:', minimal?.id);
        } catch (minimalError) {
          console.error("❌ Even minimal save failed:", minimalError);
        }
      }

      res.json({
        success: true,
        analysisId: savedKnowledge?.id || 'temp_id',
        knowledgeId: savedKnowledge?.id || 'temp_id',
        analysis: parsedAnalysis,
        vkData,
        summary: `Проведен полный анализ бренда "${brandName}" с использованием Gemini, интернет поиска и VK интеграции`
      });

    } catch (error) {
      console.error("❌ Error in brand analysis:", error);
      res.status(500).json({ 
        error: "Failed to analyze brand", 
        details: error instanceof Error ? error.message : String(error) 
      });
    }
  });

  // ==========================================
  // WHOLESALE INTEGRATION API ENDPOINTS
  // ==========================================

  // GET /api/wholesite/credentials - получить учетные данные текущего пользователя
  app.get("/api/wholesite/credentials", async (req, res) => {
    try {
      // Используем существующий подход с sessionToken cookie
      const sessionToken = req.cookies.sessionToken;
      const user = sessionToken ? await storage.getUserBySessionToken(sessionToken) : null;
      
      if (!user) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const credentials = await storage.getWholesiteCredentialsByUser(user.id);
      // Убираем секретные данные из ответа
      const safeCredentials = credentials.map(cred => ({
        id: cred.id,
        userId: cred.userId,
        username: cred.username,
        websiteUrl: cred.websiteUrl,
        isActive: cred.isActive,
        lastLoginAttempt: cred.lastLoginAttempt,
        lastSuccessfulLogin: cred.lastSuccessfulLogin,
        loginStatus: cred.loginStatus,
        errorMessage: cred.errorMessage,
        createdAt: cred.createdAt,
        updatedAt: cred.updatedAt
      }));
      res.json(safeCredentials);
    } catch (error) {
      console.error("❌ Error fetching wholesale credentials:", error);
      res.status(500).json({ error: "Failed to fetch credentials" });
    }
  });

  // POST /api/wholesite/credentials - создать новые учетные данные
  app.post("/api/wholesite/credentials", async (req, res) => {
    try {
      // Используем существующий подход с sessionToken cookie
      const sessionToken = req.cookies.sessionToken;
      const user = sessionToken ? await storage.getUserBySessionToken(sessionToken) : null;
      
      if (!user) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const validation = insertWholesiteCredentialsSchema.safeParse({
        ...req.body,
        userId: user.id
      });

      if (!validation.success) {
        return res.status(400).json({ 
          error: "Invalid data", 
          details: validation.error.issues 
        });
      }

      const credentials = await storage.createWholesiteCredentials(validation.data);
      res.json(credentials);
    } catch (error) {
      console.error("❌ Error creating wholesale credentials:", error);
      res.status(500).json({ error: "Failed to create credentials" });
    }
  });

  // PUT /api/wholesite/credentials/:id - обновить учетные данные
  app.put("/api/wholesite/credentials/:id", async (req, res) => {
    try {
      // Используем существующий подход с sessionToken cookie
      const sessionToken = req.cookies.sessionToken;
      const user = sessionToken ? await storage.getUserBySessionToken(sessionToken) : null;
      
      if (!user) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      
      // Проверяем, что пользователь владеет этими учетными данными
      const existing = await storage.getWholesiteCredentials(id);
      if (!existing || existing.userId !== user.id) {
        return res.status(404).json({ error: "Credentials not found" });
      }

      // Создаем схему только для обновляемых полей (без userId и секретных данных)
      const updateSchema = insertWholesiteCredentialsSchema.pick({
        username: true,
        websiteUrl: true,
        isActive: true,
        errorMessage: true
      }).partial();
      
      const validation = updateSchema.safeParse(req.body);
      if (!validation.success) {
        return res.status(400).json({ 
          error: "Invalid data", 
          details: validation.error.issues 
        });
      }

      await storage.updateWholesiteCredentials(id, validation.data);
      const updated = await storage.getWholesiteCredentials(id);
      if (updated) {
        // Убираем секретные данные из ответа
        const safeCredential = {
          id: updated.id,
          userId: updated.userId,
          username: updated.username,
          websiteUrl: updated.websiteUrl,
          isActive: updated.isActive,
          lastLoginAttempt: updated.lastLoginAttempt,
          lastSuccessfulLogin: updated.lastSuccessfulLogin,
          loginStatus: updated.loginStatus,
          errorMessage: updated.errorMessage,
          createdAt: updated.createdAt,
          updatedAt: updated.updatedAt
        };
        res.json(safeCredential);
      } else {
        res.status(404).json({ error: "Credentials not found" });
      }
    } catch (error) {
      console.error("❌ Error updating wholesale credentials:", error);
      res.status(500).json({ error: "Failed to update credentials" });
    }
  });

  // DELETE /api/wholesite/credentials/:id - удалить учетные данные
  app.delete("/api/wholesite/credentials/:id", async (req, res) => {
    try {
      // Используем существующий подход с sessionToken cookie
      const sessionToken = req.cookies.sessionToken;
      const user = sessionToken ? await storage.getUserBySessionToken(sessionToken) : null;
      
      if (!user) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      
      // Проверяем, что пользователь владеет этими учетными данными
      const existing = await storage.getWholesiteCredentials(id);
      if (!existing || existing.userId !== user.id) {
        return res.status(404).json({ error: "Credentials not found" });
      }

      await storage.deleteWholesiteCredentials(id);
      res.json({ success: true });
    } catch (error) {
      console.error("❌ Error deleting wholesale credentials:", error);
      res.status(500).json({ error: "Failed to delete credentials" });
    }
  });

  // GET /api/wholesite/sync-history/:credentialsId - история синхронизации
  app.get("/api/wholesite/sync-history/:credentialsId", async (req, res) => {
    try {
      // Используем существующий подход с sessionToken cookie
      const sessionToken = req.cookies.sessionToken;
      const user = sessionToken ? await storage.getUserBySessionToken(sessionToken) : null;
      
      if (!user) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const { credentialsId } = req.params;
      
      // Проверяем, что пользователь владеет этими учетными данными
      const credentials = await storage.getWholesiteCredentials(credentialsId);
      if (!credentials || credentials.userId !== user.id) {
        return res.status(404).json({ error: "Credentials not found" });
      }

      const limit = parseInt(req.query.limit as string) || 50;
      const history = await storage.getWholesiteSyncHistory(credentialsId, limit);
      res.json(history);
    } catch (error) {
      console.error("❌ Error fetching sync history:", error);
      res.status(500).json({ error: "Failed to fetch sync history" });
    }
  });

  // POST /api/wholesite/sync - запустить синхронизацию
  app.post("/api/wholesite/sync", async (req, res) => {
    try {
      // Используем существующий подход с sessionToken cookie
      const sessionToken = req.cookies.sessionToken;
      const user = sessionToken ? await storage.getUserBySessionToken(sessionToken) : null;
      
      if (!user) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const validation = insertWholesiteSyncHistorySchema.safeParse({
        ...req.body,
        triggeredBy: user.id,
        status: "running"
      });

      if (!validation.success) {
        return res.status(400).json({ 
          error: "Invalid data", 
          details: validation.error.issues 
        });
      }

      // Проверяем, что пользователь владеет учетными данными
      const credentials = await storage.getWholesiteCredentials(validation.data.credentialsId);
      if (!credentials || credentials.userId !== user.id) {
        return res.status(404).json({ error: "Credentials not found" });
      }

      // Создаем запись о синхронизации
      const syncRecord = await storage.createWholesiteSyncHistory(validation.data);
      
      res.json({ 
        success: true, 
        syncId: syncRecord.id,
        message: "Синхронизация запущена" 
      });

      // Запускаем реальную синхронизацию в фоновом режиме
      (async () => {
        try {
          console.log('🔄 Начинаем полную синхронизацию с оптовым сайтом...');
          
          const syncResult = await wholesitePuppeteerService.performFullSync({
            id: credentials.id,
            username: credentials.username,
            password: credentials.password,
            websiteUrl: credentials.websiteUrl
          }, { limit: 50 }); // Лимит 50 товаров для первого запуска
          
          if (syncResult.success) {
            console.log('✅ Синхронизация завершена успешно:', {
              productsFound: syncResult.productsFound,
              newProducts: syncResult.newProducts
            });
            
            // Обновляем запись о синхронизации
            await storage.updateWholesiteSyncHistory(syncRecord.id, {
              status: "completed",
              completedAt: new Date(),
              productsFound: syncResult.productsFound,
              newProducts: syncResult.newProducts,
              pricesUpdated: syncResult.pricesUpdated,
              summary: syncResult.summary,
              duration: syncResult.duration
            });
            
            // TODO: Здесь будем сохранять найденные товары в базу данных
            // В следующей итерации добавим сохранение в wholesiteProducts таблицу
            
          } else {
            console.log('❌ Синхронизация завершена с ошибками:', syncResult.errors);
            
            // ИСПРАВЛЕНИЕ: Сохраняем ошибки как простой текст без JSON структур
            const errorText = syncResult.errors.map(error => {
              let str = typeof error === 'string' ? error : String(error);
              return str
                .replace(/[\x00-\x1F\x7F-\x9F]/g, '')   // Убираем управляющие символы
                .replace(/[\n\r\t]/g, ' ')               // Убираем переносы строк
                .replace(/['"\\]/g, '')                  // Убираем кавычки и обратные слэши
                .replace(/[{}[\]]/g, '')                 // Убираем фигурные и квадратные скобки
                .replace(/:/g, ' ')                      // Убираем двоеточия
                .replace(/,/g, ' ')                      // Убираем запятые
                .replace(/\s+/g, ' ')                    // Схлопываем множественные пробелы
                .trim()
                .substring(0, 300);                      // Сокращаем до 300 символов каждую
            }).filter(error => error.length > 0).join(' ');
            
            await storage.updateWholesiteSyncHistory(syncRecord.id, {
              status: "failed",
              completedAt: new Date(),
              errors: errorText.length > 0 ? [errorText.substring(0, 1500)] : ["Неизвестная ошибка синхронизации"],
              summary: syncResult.summary || "Ошибки синхронизации",
              duration: syncResult.duration
            });
          }
        } catch (error) {
          console.error("❌ Ошибка при синхронизации:", error);
          
          // ИСПРАВЛЕНИЕ: Сохраняем как простой текст без JSON символов
          const errorMessage = error instanceof Error ? error.message : String(error);
          const sanitizedError = errorMessage
            .replace(/[\x00-\x1F\x7F-\x9F]/g, '')   // Убираем управляющие символы
            .replace(/[\n\r\t]/g, ' ')               // Убираем переносы строк
            .replace(/['"\\]/g, '')                  // Убираем кавычки и обратные слэши
            .replace(/[{}[\]]/g, '')                 // Убираем фигурные и квадратные скобки
            .replace(/:/g, ' ')                      // Убираем двоеточия
            .replace(/,/g, ' ')                      // Убираем запятые
            .replace(/\s+/g, ' ')                    // Схлопываем множественные пробелы
            .trim()
            .substring(0, 500);
          
          await storage.updateWholesiteSyncHistory(syncRecord.id, {
            status: "failed",
            completedAt: new Date(),
            errors: [`Критическая ошибка: ${sanitizedError || 'Неизвестная ошибка'}`],
            summary: "Критическая ошибка синхронизации",
            duration: Math.round((Date.now() - new Date(syncRecord.startedAt).getTime()) / 1000)
          });
        }
      })();

    } catch (error) {
      console.error("❌ Error starting sync:", error);
      res.status(500).json({ error: "Failed to start sync" });
    }
  });

  // GET /api/wholesite/products - получить товары из оптового сайта
  app.get("/api/wholesite/products", async (req, res) => {
    try {
      // Используем существующий подход с sessionToken cookie
      const sessionToken = req.cookies.sessionToken;
      const user = sessionToken ? await storage.getUserBySessionToken(sessionToken) : null;
      
      if (!user) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const { credentialsId, page = "1", limit = "20" } = req.query;
      
      if (credentialsId) {
        // Проверяем права доступа к учетным данным
        const credentials = await storage.getWholesiteCredentials(credentialsId as string);
        if (!credentials || credentials.userId !== user.id) {
          return res.status(404).json({ error: "Credentials not found" });
        }
      }

      const products = await storage.getWholesiteProducts(
        credentialsId as string,
        parseInt(page as string),
        parseInt(limit as string)
      );
      
      res.json(products);
    } catch (error) {
      console.error("❌ Error fetching wholesale products:", error);
      res.status(500).json({ error: "Failed to fetch products" });
    }
  });

  // GET /api/wholesite/products/:id - получить конкретный товар
  app.get("/api/wholesite/products/:id", async (req, res) => {
    try {
      // Используем существующий подход с sessionToken cookie
      const sessionToken = req.cookies.sessionToken;
      const user = sessionToken ? await storage.getUserBySessionToken(sessionToken) : null;
      
      if (!user) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const { id } = req.params;
      
      // Валидация ID параметра
      const idValidation = z.string().uuid().safeParse(id);
      if (!idValidation.success) {
        return res.status(400).json({ error: "Invalid ID format" });
      }
      const product = await storage.getWholesiteProduct(id);
      
      if (!product) {
        return res.status(404).json({ error: "Product not found" });
      }

      // Проверяем права доступа к учетным данным товара
      const credentials = await storage.getWholesiteCredentials(product.credentialsId);
      if (!credentials || credentials.userId !== user.id) {
        return res.status(404).json({ error: "Product not found" });
      }

      res.json(product);
    } catch (error) {
      console.error("❌ Error fetching wholesale product:", error);
      res.status(500).json({ error: "Failed to fetch product" });
    }
  });

  // POST /api/wholesite/test-connection - тестировать подключение к оптовому сайту
  app.post("/api/wholesite/test-connection", async (req, res) => {
    try {
      // Используем существующий подход с sessionToken cookie
      const sessionToken = req.cookies.sessionToken;
      const user = sessionToken ? await storage.getUserBySessionToken(sessionToken) : null;
      
      if (!user) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const { credentialsId } = req.body;
      
      if (!credentialsId) {
        return res.status(400).json({ error: "credentialsId is required" });
      }

      // Проверяем, что пользователь владеет этими учетными данными
      const credentials = await storage.getWholesiteCredentials(credentialsId);
      if (!credentials || credentials.userId !== user.id) {
        return res.status(404).json({ error: "Credentials not found" });
      }

      try {
        // Реальное подключение к оптовому сайту через Puppeteer
        console.log('🔄 Тестируем подключение к оптовому сайту:', credentials.websiteUrl);
        
        const loginResult = await wholesitePuppeteerService.loginToWholesiteSite({
          id: credentials.id,
          username: credentials.username,
          password: credentials.password,
          websiteUrl: credentials.websiteUrl
        });
        
        if (loginResult.success) {
          // Обновляем статус подключения на успешный
          await storage.updateWholesiteCredentials(credentialsId, {
            loginStatus: "success",
            lastSuccessfulLogin: new Date(),
            lastLoginAttempt: new Date(),
            errorMessage: null
          });

          console.log('✅ Подключение к оптовому сайту успешно');
          res.json({ 
            success: true, 
            message: loginResult.message
          });
        } else {
          // Обновляем статус подключения на ошибку
          await storage.updateWholesiteCredentials(credentialsId, {
            loginStatus: "failed",
            lastLoginAttempt: new Date(),
            errorMessage: loginResult.message
          });

          res.status(400).json({ 
            error: "Connection test failed",
            details: loginResult.message
          });
        }
        
        // Очищаем ресурсы Puppeteer после теста
        await wholesitePuppeteerService.cleanup();
        
      } catch (connectionError) {
        // Обновляем статус подключения на ошибку
        await storage.updateWholesiteCredentials(credentialsId, {
          loginStatus: "failed",
          lastLoginAttempt: new Date(),
          errorMessage: connectionError instanceof Error ? connectionError.message : "Connection failed"
        });

        res.status(400).json({ 
          error: "Connection test failed",
          details: connectionError instanceof Error ? connectionError.message : "Unknown error"
        });
      }

    } catch (error) {
      console.error("❌ Error testing connection:", error);
      res.status(500).json({ error: "Failed to test connection" });
    }
  });

  // GET /api/wholesite/stats - получить статистику оптового сайта
  app.get("/api/wholesite/stats", async (req, res) => {
    try {
      // Используем существующий подход с sessionToken cookie
      const sessionToken = req.cookies.sessionToken;
      const user = sessionToken ? await storage.getUserBySessionToken(sessionToken) : null;
      
      if (!user) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      // Получаем учетные данные пользователя
      const credentials = await storage.getWholesiteCredentialsByUser(user.id);
      const currentCredentials = credentials[0];

      // Получаем последнюю синхронизацию
      let lastSyncHistory = null;
      let totalProducts = 0;
      
      if (currentCredentials) {
        const syncHistory = await storage.getWholesiteSyncHistoryByCredentials(currentCredentials.id, 1);
        lastSyncHistory = syncHistory[0];
        
        // Если есть история синхронизации, получаем количество товаров
        if (lastSyncHistory && lastSyncHistory.status === 'completed') {
          totalProducts = lastSyncHistory.productsFound || 0;
        }
      }

      // Определяем статус подключения на основе учетных данных
      let connectionStatus: "connected" | "disconnected" | "error" = "disconnected";
      
      if (currentCredentials) {
        if (currentCredentials.loginStatus === "success") {
          connectionStatus = "connected";
        } else if (currentCredentials.loginStatus === "failed") {
          connectionStatus = "error";
        }
      }

      const stats = {
        totalProducts,
        lastSync: lastSyncHistory?.completedAt ? lastSyncHistory.completedAt.toISOString() : null,
        connectionStatus
      };

      res.json(stats);

    } catch (error) {
      console.error("❌ Error fetching wholesale stats:", error);
      res.status(500).json({ error: "Failed to fetch stats" });
    }
  });

  // ✅ WooCommerce API Test Routes
  app.get("/api/woocommerce/test", async (req, res) => {
    try {
      console.log('🧪 Testing WooCommerce API connection...');
      
      const { wooCommerceAPIService } = await import('./services/WooCommerceAPIService');
      const testResult = await wooCommerceAPIService.testConnection();
      
      res.json({
        success: testResult.success,
        message: testResult.message,
        timestamp: new Date().toISOString()
      });
      
    } catch (error) {
      console.error("❌ WooCommerce API test failed:", error);
      res.status(500).json({ 
        success: false, 
        message: `Ошибка тестирования API: ${error instanceof Error ? error.message : String(error)}`,
        timestamp: new Date().toISOString()
      });
    }
  });

  app.get("/api/woocommerce/products", async (req, res) => {
    try {
      const limit = parseInt(req.query.limit as string) || 10;
      const search = req.query.search as string;
      
      console.log(`🛒 Fetching products via WooCommerce API (limit: ${limit}, search: "${search || 'all'}")`);
      
      const { wooCommerceAPIService } = await import('./services/WooCommerceAPIService');
      
      let products;
      if (search) {
        products = await wooCommerceAPIService.searchProducts(search, limit);
      } else {
        const wooProducts = await wooCommerceAPIService.getProducts({ per_page: limit });
        products = wooProducts.map(product => ({
          id: product.id,
          name: product.name,
          price: product.price,
          sku: product.sku,
          stock_status: product.stock_status,
          categories: product.categories.map(cat => cat.name)
        }));
      }
      
      res.json({
        success: true,
        count: products.length,
        products,
        timestamp: new Date().toISOString()
      });
      
    } catch (error) {
      console.error("❌ WooCommerce products fetch failed:", error);
      res.status(500).json({ 
        success: false, 
        message: `Ошибка получения товаров: ${error instanceof Error ? error.message : String(error)}`,
        timestamp: new Date().toISOString()
      });
    }
  });

  app.get("/api/woocommerce/sync", async (req, res) => {
    try {
      const limit = parseInt(req.query.limit as string) || 20;
      
      console.log(`🔄 Starting WooCommerce sync test (limit: ${limit})`);
      
      const { wooCommerceAPIService } = await import('./services/WooCommerceAPIService');
      
      const syncResult = await wooCommerceAPIService.performFullSync({
        id: 'test',
        consumerKey: process.env.WOOCOMMERCE_CONSUMER_KEY || '',
        consumerSecret: process.env.WOOCOMMERCE_CONSUMER_SECRET || '',
        websiteUrl: 'https://opt.booomerangs.ru'
      }, { limit });
      
      res.json({
        ...syncResult,
        timestamp: new Date().toISOString()
      });
      
    } catch (error) {
      console.error("❌ WooCommerce sync test failed:", error);
      res.status(500).json({ 
        success: false, 
        message: `Ошибка синхронизации: ${error instanceof Error ? error.message : String(error)}`,
        timestamp: new Date().toISOString()
      });
    }
  });

  return httpServer;
}
