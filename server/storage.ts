import { type User, type InsertUser, type Message, type InsertMessage, type MessageWithUser, type ConversationSummary, type InsertSummary, type Task, type InsertTask, type TaskWithUsers, type DesignMode, type InsertDesignMode, type WholesaleClient, type InsertWholesaleClient, type WholesaleClientWithUser, type VkMessage, type InsertVkMessage, type VkContact, type InsertVkContact, type VkContactWithClient, type VkMessageWithContact, type VkIntegrationSettings, type InsertVkIntegrationSettings, type VkMessageTemplate, type InsertVkMessageTemplate, type UserSession, type InsertUserSession, type BrandKnowledge, type InsertBrandKnowledge, type BrandProduct, type InsertBrandProduct, type BrandPrice, type InsertBrandPrice, type BrandCategory, type InsertBrandCategory, type BrandAnalysisHistory, type InsertBrandAnalysisHistory, type BrandProductWithPrices, type BrandPriceWithProduct, type BrandCategoryWithChildren, type WholesiteCredentials, type InsertWholesiteCredentials, type WholesiteSyncHistory, type InsertWholesiteSyncHistory, type WholesiteProduct, type InsertWholesiteProduct, type WholesaleSession, type InsertWholesaleSession, users, messages, conversationSummaries, tasks, designModes, wholesaleClients, vkMessages, vkContacts, vkIntegrationSettings, vkMessageTemplates, userSessions, brandKnowledge, brandProducts, brandPrices, brandCategories, brandAnalysisHistory, wholesiteCredentials, wholesiteSyncHistory, wholesiteProducts, wholesaleSessions } from "@shared/schema";
import { randomUUID } from "crypto";
import bcrypt from "bcryptjs";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { eq, desc, and, sql, or, isNull, lt } from "drizzle-orm";
import { encryptPassword, decryptPassword } from "./services/WholesiteEncryptionService";

export interface IStorage {
  // User operations
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  updateUser(id: string, updates: Partial<InsertUser>): Promise<User | null>;
  updateUserOnlineStatus(id: string, isOnline: boolean): Promise<void>;
  updateUserInteractions(id: string): Promise<void>;
  updateUserLastLogin(id: string): Promise<void>;
  getAllUsers(): Promise<User[]>;
  
  // Authentication operations
  authenticateUser(username: string, password: string): Promise<User | null>;
  createUserSession(userId: string, sessionToken: string, expiresAt: Date): Promise<void>;
  getUserBySessionToken(sessionToken: string): Promise<User | null>;
  deleteUserSession(sessionToken: string): Promise<void>;
  cleanExpiredSessions(): Promise<void>;
  
  // Message operations
  createMessage(message: InsertMessage): Promise<Message>;
  getMessage(id: string): Promise<Message | undefined>;
  getMessages(limit?: number, chatType?: string, userId?: string): Promise<MessageWithUser[]>;
  updateMessage(id: string, updates: Partial<InsertMessage>): Promise<void>;
  updateMessageTyping(userId: string, isTyping: boolean): Promise<void>;
  deleteTypingMessages(): Promise<void>;
  clearAll(): Promise<void>;
  clearMessagesByChatType(chatType: string, userId?: string): Promise<void>;
  
  // AI Memory operations
  getMessageCount(chatType: string, userId?: string): Promise<number>;
  createSummary(summary: InsertSummary): Promise<ConversationSummary>;
  getSummaries(chatType: string, userId?: string, limit?: number): Promise<ConversationSummary[]>;
  getMessagesForSummary(chatType: string, startIndex: number, endIndex: number, userId?: string): Promise<MessageWithUser[]>;
  getLastSummaryIndex(chatType: string, userId?: string): Promise<number>;
  
  // Task operations
  createTask(task: InsertTask): Promise<Task>;
  getTasks(chatType?: string, userId?: string): Promise<TaskWithUsers[]>;
  getTask(id: string): Promise<TaskWithUsers | undefined>;
  updateTask(id: string, updates: Partial<InsertTask>): Promise<Task>;
  deleteTask(id: string): Promise<void>;
  getTasksByStatus(status: string, chatType?: string): Promise<TaskWithUsers[]>;
  getTasksByAssignee(assigneeId: string, chatType?: string): Promise<TaskWithUsers[]>;
  
  // Design mode operations
  getDesignMode(userId: string): Promise<DesignMode | undefined>;
  setDesignMode(userId: string, mode: "concept" | "prints"): Promise<DesignMode>;
  
  // Wholesale client operations
  createClient(client: InsertWholesaleClient): Promise<WholesaleClient>;
  getClient(id: string): Promise<WholesaleClientWithUser | undefined>;
  getClients(limit?: number, filters?: {
    status?: string;
    region?: string;
    businessType?: string;
    search?: string;
  }): Promise<WholesaleClientWithUser[]>;
  updateClient(id: string, updates: Partial<InsertWholesaleClient>): Promise<WholesaleClient>;
  deleteClient(id: string): Promise<void>;
  deleteAllClients(): Promise<void>;
  getClientsByTag(tag: string): Promise<WholesaleClientWithUser[]>;
  searchClientsByUrl(url: string): Promise<WholesaleClient | undefined>;
  
  // VK operations
  // VK Messages
  createVkMessage(message: InsertVkMessage): Promise<VkMessage>;
  upsertVkMessage(message: InsertVkMessage): Promise<VkMessage>;
  getVkMessages(limit?: number, vkUserId?: number): Promise<VkMessageWithContact[]>;
  getVkMessage(id: string): Promise<VkMessage | undefined>;
  updateVkMessage(id: string, updates: Partial<InsertVkMessage>): Promise<void>;
  deleteVkMessage(id: string): Promise<void>;
  getVkMessageByMessageId(vkMessageId: number): Promise<VkMessage | undefined>;
  getVkMessageCountByUserId(vkUserId: number): Promise<number>;
  getVkMessagesByUserId(vkUserId: number): Promise<VkMessageWithContact[]>;
  getUnreadVkMessages(): Promise<VkMessageWithContact[]>;
  getHotLeadMessages(): Promise<VkMessageWithContact[]>;
  deleteAllVkMessages(): Promise<void>;
  
  // VK Contacts
  createVkContact(contact: InsertVkContact): Promise<VkContact>;
  getVkContacts(limit?: number): Promise<VkContactWithClient[]>;
  getVkContact(vkUserId: number): Promise<VkContactWithClient | undefined>;
  updateVkContact(vkUserId: number, updates: Partial<InsertVkContact>): Promise<void>;
  deleteVkContact(vkUserId: number): Promise<void>;
  getVkContactsByLeadStatus(status: string): Promise<VkContactWithClient[]>;
  searchVkContactsByName(searchQuery: string): Promise<VkContactWithClient[]>;
  upsertVkContact(contact: InsertVkContact): Promise<VkContact>;
  
  // VK Integration Settings
  createVkIntegrationSettings(settings: InsertVkIntegrationSettings): Promise<VkIntegrationSettings>;
  getVkIntegrationSettings(userId: string): Promise<VkIntegrationSettings | undefined>;
  updateVkIntegrationSettings(userId: string, updates: Partial<InsertVkIntegrationSettings>): Promise<void>;
  deleteVkIntegrationSettings(userId: string): Promise<void>;
  
  // VK Message Templates
  createVkMessageTemplate(template: InsertVkMessageTemplate): Promise<VkMessageTemplate>;
  getVkMessageTemplates(userId: string): Promise<VkMessageTemplate[]>;
  getVkMessageTemplate(id: string): Promise<VkMessageTemplate | undefined>;
  updateVkMessageTemplate(id: string, updates: Partial<InsertVkMessageTemplate>): Promise<void>;
  deleteVkMessageTemplate(id: string): Promise<void>;
  incrementTemplateUsage(id: string): Promise<void>;
  
  // Brand Knowledge operations
  createBrandKnowledge(knowledge: InsertBrandKnowledge): Promise<BrandKnowledge>;
  getBrandKnowledge(id: string): Promise<BrandKnowledge | undefined>;
  getBrandKnowledgeByCategory(category: string, subCategory?: string): Promise<BrandKnowledge[]>;
  getAllBrandKnowledge(limit?: number): Promise<BrandKnowledge[]>;
  searchBrandKnowledge(query: string): Promise<BrandKnowledge[]>;
  updateBrandKnowledge(id: string, updates: Partial<InsertBrandKnowledge>): Promise<void>;
  deleteBrandKnowledge(id: string): Promise<void>;
  
  // Brand Products operations
  createBrandProduct(product: InsertBrandProduct): Promise<BrandProduct>;
  getBrandProduct(id: string): Promise<BrandProduct | undefined>;
  getBrandProducts(limit?: number): Promise<BrandProductWithPrices[]>;
  getBrandProductsByCategory(category: string): Promise<BrandProductWithPrices[]>;
  searchBrandProducts(query: string): Promise<BrandProductWithPrices[]>;
  updateBrandProduct(id: string, updates: Partial<InsertBrandProduct>): Promise<void>;
  deleteBrandProduct(id: string): Promise<void>;
  
  // Brand Prices operations
  createBrandPrice(price: InsertBrandPrice): Promise<BrandPrice>;
  getBrandPrice(id: string): Promise<BrandPrice | undefined>;
  getBrandPrices(limit?: number): Promise<BrandPriceWithProduct[]>;
  getBrandPricesByType(priceType: string): Promise<BrandPriceWithProduct[]>;
  getBrandPricesByProduct(productId: string): Promise<BrandPrice[]>;
  updateBrandPrice(id: string, updates: Partial<InsertBrandPrice>): Promise<void>;
  deleteBrandPrice(id: string): Promise<void>;
  
  // Brand Categories operations
  createBrandCategory(category: InsertBrandCategory): Promise<BrandCategory>;
  getBrandCategory(id: string): Promise<BrandCategory | undefined>;
  getBrandCategories(): Promise<BrandCategoryWithChildren[]>;
  getBrandCategoriesByLevel(level: number): Promise<BrandCategory[]>;
  updateBrandCategory(id: string, updates: Partial<InsertBrandCategory>): Promise<void>;
  deleteBrandCategory(id: string): Promise<void>;
  
  // Brand Analysis History operations
  createBrandAnalysisHistory(analysis: InsertBrandAnalysisHistory): Promise<BrandAnalysisHistory>;
  getBrandAnalysisHistory(id: string): Promise<BrandAnalysisHistory | undefined>;
  getBrandAnalysisHistoryByType(analysisType: string, limit?: number): Promise<BrandAnalysisHistory[]>;
  getLatestBrandAnalysis(analysisType?: string): Promise<BrandAnalysisHistory | undefined>;
  updateBrandAnalysisHistory(id: string, updates: Partial<InsertBrandAnalysisHistory>): Promise<void>;
  deleteBrandAnalysisHistory(id: string): Promise<void>;
  
  // Wholesale Credentials operations
  createWholesiteCredentials(credentials: InsertWholesiteCredentials): Promise<WholesiteCredentials>;
  getWholesiteCredentials(id: string): Promise<WholesiteCredentials | undefined>;
  getWholesiteCredentialsByUser(userId: string): Promise<WholesiteCredentials[]>;
  getWholesiteCredentialsByWebsite(userId: string, websiteUrl: string): Promise<WholesiteCredentials | undefined>;
  updateWholesiteCredentials(id: string, updates: Partial<InsertWholesiteCredentials>): Promise<WholesiteCredentials | null>;
  deleteWholesiteCredentials(id: string): Promise<void>;
  
  // Wholesale Sync History operations
  createWholesiteSyncHistory(sync: InsertWholesiteSyncHistory): Promise<WholesiteSyncHistory>;
  getWholesiteSyncHistory(id: string): Promise<WholesiteSyncHistory | undefined>;
  getWholesiteSyncHistoryByCredentials(credentialsId: string, limit?: number): Promise<WholesiteSyncHistory[]>;
  getLatestWholesiteSync(credentialsId: string): Promise<WholesiteSyncHistory | undefined>;
  updateWholesiteSyncHistory(id: string, updates: Partial<InsertWholesiteSyncHistory>): Promise<WholesiteSyncHistory | null>;
  deleteWholesiteSyncHistory(id: string): Promise<void>;
  
  // Wholesale Products operations
  createWholesiteProduct(product: InsertWholesiteProduct): Promise<WholesiteProduct>;
  getWholesiteProduct(id: string): Promise<WholesiteProduct | undefined>;
  getWholesiteProductsByCredentials(credentialsId: string, limit?: number): Promise<WholesiteProduct[]>;
  getWholesiteProductBySku(credentialsId: string, wholesiteSku: string): Promise<WholesiteProduct | undefined>;
  searchWholesiteProducts(credentialsId: string, query: string): Promise<WholesiteProduct[]>;
  updateWholesiteProduct(id: string, updates: Partial<InsertWholesiteProduct>): Promise<WholesiteProduct | null>;
  deleteWholesiteProduct(id: string): Promise<void>;
  deleteWholesiteProductsByCredentials(credentialsId: string): Promise<void>;
  
  // Wholesale Session operations
  createWholesaleSession(session: InsertWholesaleSession): Promise<WholesaleSession>;
  getActiveWholesaleSession(userId: string): Promise<WholesaleSession | undefined>;
  updateWholesaleSession(userId: string, updates: Partial<InsertWholesaleSession>): Promise<WholesaleSession | null>;
  expireWholesaleSession(userId: string): Promise<void>;
  cleanExpiredWholesaleSessions(): Promise<void>;
}

export class MemStorage implements IStorage {
  private users: Map<string, User>;
  private messages: Map<string, Message>;
  private summaries: Map<string, ConversationSummary>;
  private tasks: Map<string, Task>;
  private designModes: Map<string, DesignMode>;
  private clients: Map<string, WholesaleClient>;
  private vkMessages: Map<string, VkMessage>;
  private vkContacts: Map<number, VkContact>;
  private vkSettings: Map<string, VkIntegrationSettings>;
  private vkTemplates: Map<string, VkMessageTemplate>;
  private brandKnowledge: Map<string, BrandKnowledge>;
  private brandProducts: Map<string, BrandProduct>;
  private brandPrices: Map<string, BrandPrice>;
  private brandCategories: Map<string, BrandCategory>;
  private brandAnalysisHistory: Map<string, BrandAnalysisHistory>;
  private wholesiteCredentials: Map<string, WholesiteCredentials>;
  private wholesiteSyncHistory: Map<string, WholesiteSyncHistory>;
  private wholesiteProducts: Map<string, WholesiteProduct>;
  private wholesaleSessions: Map<string, WholesaleSession>;

  constructor() {
    this.users = new Map();
    this.messages = new Map();
    this.summaries = new Map();
    this.tasks = new Map();
    this.designModes = new Map();
    this.clients = new Map();
    this.vkMessages = new Map();
    this.vkContacts = new Map();
    this.vkSettings = new Map();
    this.vkTemplates = new Map();
    this.brandKnowledge = new Map();
    this.brandProducts = new Map();
    this.brandPrices = new Map();
    this.brandCategories = new Map();
    this.brandAnalysisHistory = new Map();
    this.wholesiteCredentials = new Map();
    this.wholesiteSyncHistory = new Map();
    this.wholesiteProducts = new Map();
    this.wholesaleSessions = new Map();
  }

  async getUser(id: string): Promise<User | undefined> {
    return this.users.get(id);
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    return Array.from(this.users.values()).find(
      (user) => user.username === username,
    );
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const id = randomUUID();
    
    // Hash password before storing
    const hashedPassword = await bcrypt.hash(insertUser.password, 10);
    
    const user: User = { 
      ...insertUser, 
      id,
      password: hashedPassword,
      lastSeen: new Date(),
      avatar: insertUser.avatar || null,
      isOnline: insertUser.isOnline || false,
      favoriteStyles: insertUser.favoriteStyles || null,
      communicationStyle: insertUser.communicationStyle || "standard",
      totalInteractions: 0,
      lastLogin: null,
      createdAt: new Date(),
      workPhone: insertUser.workPhone || null,
      workEmail: insertUser.workEmail || null,
      department: insertUser.department || null,
      position: insertUser.position || null,
      responsibilities: insertUser.responsibilities || null,
      workingHours: insertUser.workingHours || null,
      personalNotes: insertUser.personalNotes || null,
      isActive: insertUser.isActive !== false,
    };
    this.users.set(id, user);
    return user;
  }

  async updateUserOnlineStatus(id: string, isOnline: boolean): Promise<void> {
    const user = this.users.get(id);
    if (user) {
      user.isOnline = isOnline;
      user.lastSeen = new Date();
      this.users.set(id, user);
    }
  }

  async updateUserInteractions(id: string): Promise<void> {
    const user = this.users.get(id);
    if (user) {
      user.totalInteractions = (user.totalInteractions || 0) + 1;
      this.users.set(id, user);
    }
  }

  async getAllUsers(): Promise<User[]> {
    return Array.from(this.users.values());
  }

  async updateUser(id: string, updates: Partial<InsertUser>): Promise<User | null> {
    const existingUser = this.users.get(id);
    if (!existingUser) {
      return null;
    }

    // Hash password if it's being updated
    let updatedData = { ...updates };
    if (updates.password) {
      const hashedPassword = await bcrypt.hash(updates.password, 10);
      updatedData.password = hashedPassword;
    }

    const updatedUser: User = {
      ...existingUser,
      ...updatedData,
      // Preserve original fields that shouldn't be overridden
      id: existingUser.id,
      createdAt: existingUser.createdAt,
      totalInteractions: existingUser.totalInteractions,
      lastLogin: existingUser.lastLogin,
    };

    this.users.set(id, updatedUser);
    return updatedUser;
  }

  async updateUserLastLogin(id: string): Promise<void> {
    const user = this.users.get(id);
    if (user) {
      user.lastLogin = new Date();
      this.users.set(id, user);
    }
  }

  // Authentication methods (simplified for in-memory storage)
  private sessions: Map<string, { userId: string; expiresAt: Date }> = new Map();

  async authenticateUser(username: string, password: string): Promise<User | null> {
    const user = await this.getUserByUsername(username);
    if (user && user.isActive) {
      const isPasswordValid = await bcrypt.compare(password, user.password);
      if (isPasswordValid) {
        return user;
      }
    }
    return null;
  }

  async createUserSession(userId: string, sessionToken: string, expiresAt: Date): Promise<void> {
    this.sessions.set(sessionToken, { userId, expiresAt });
  }

  async getUserBySessionToken(sessionToken: string): Promise<User | null> {
    const session = this.sessions.get(sessionToken);
    if (!session || session.expiresAt < new Date()) {
      if (session) this.sessions.delete(sessionToken);
      return null;
    }
    return await this.getUser(session.userId) || null;
  }

  async deleteUserSession(sessionToken: string): Promise<void> {
    this.sessions.delete(sessionToken);
  }

  async cleanExpiredSessions(): Promise<void> {
    const now = new Date();
    for (const [token, session] of Array.from(this.sessions.entries())) {
      if (session.expiresAt < now) {
        this.sessions.delete(token);
      }
    }
  }

  // Clean up users who haven't been seen for more than 5 minutes
  async cleanStaleOnlineUsers(): Promise<void> {
    const now = new Date();
    const fiveMinutesAgo = new Date(now.getTime() - 5 * 60 * 1000);
    
    for (const user of Array.from(this.users.values())) {
      if (user.isOnline && user.lastSeen && user.lastSeen < fiveMinutesAgo) {
        user.isOnline = false;
        this.users.set(user.id, user);
      }
    }
  }

  async createMessage(insertMessage: InsertMessage): Promise<Message> {
    const id = randomUUID();
    const message: Message = {
      ...insertMessage,
      id,
      timestamp: new Date(),
      userId: insertMessage.userId || null,
      isAI: insertMessage.isAI || false,
      isTyping: insertMessage.isTyping || false,
      chatType: insertMessage.chatType || "general",
      privateChatUserId: insertMessage.privateChatUserId || null,
      attachments: insertMessage.attachments || null,
      attachmentTypes: insertMessage.attachmentTypes || null,
      attachmentNames: insertMessage.attachmentNames || null,
      originalImageUrl: insertMessage.originalImageUrl || null,
      editPrompt: insertMessage.editPrompt || null,
    };
    this.messages.set(id, message);
    return message;
  }

  async getMessage(id: string): Promise<Message | undefined> {
    return this.messages.get(id);
  }

  async getMessages(limit: number = 50, chatType: string = "general", userId?: string): Promise<MessageWithUser[]> {
    let messages = Array.from(this.messages.values())
      .filter(msg => !msg.isTyping)
      .filter(msg => {
        // Фильтруем по типу чата
        if (chatType === "private") {
          // Приватные чаты: только сообщения конкретного пользователя
          if (!userId) return false;
          return msg.chatType === "private" && msg.privateChatUserId === userId;
        } else if (chatType === "design") {
          // Design чат: только сообщения конкретного пользователя и его AI-ответы
          if (!userId) return false;
          const isUserMessage = msg.userId === userId;
          const isAIResponse = msg.isAI === true && msg.privateChatUserId === userId;
          return msg.chatType === "design" && (isUserMessage || isAIResponse);
        } else if (chatType === "wholesale") {
          // Wholesale чат: только сообщения конкретного пользователя и его AI-ответы
          if (!userId) return false;
          const isUserMessage = msg.userId === userId;
          const isAIResponse = msg.isAI === true && msg.privateChatUserId === userId;
          return msg.chatType === "wholesale" && (isUserMessage || isAIResponse);
        } else {
          // General чат: только сообщения с chatType = "general" (публичный чат)
          return msg.chatType === "general";
        }
      })
      .sort((a, b) => (a.timestamp?.getTime() || 0) - (b.timestamp?.getTime() || 0))
      .slice(-limit);

    return messages.map(message => ({
      ...message,
      user: message.userId ? this.users.get(message.userId) : undefined,
    }));
  }

  async updateMessage(id: string, updates: Partial<InsertMessage>): Promise<void> {
    const message = this.messages.get(id);
    if (message) {
      const updatedMessage = { ...message, ...updates };
      this.messages.set(id, updatedMessage);
    }
  }

  async updateMessageTyping(userId: string, isTyping: boolean): Promise<void> {
    // Remove existing typing messages for this user
    const messagesToDelete: string[] = [];
    this.messages.forEach((message, id) => {
      if (message.userId === userId && message.isTyping) {
        messagesToDelete.push(id);
      }
    });
    messagesToDelete.forEach(id => this.messages.delete(id));

    // Add new typing message if typing
    if (isTyping) {
      const id = randomUUID();
      const message: Message = {
        id,
        content: "",
        userId,
        isAI: false,
        timestamp: new Date(),
        isTyping: true,
        chatType: "general",
        privateChatUserId: null,
        attachments: null,
        attachmentTypes: null,
        attachmentNames: null,
        originalImageUrl: null,
        editPrompt: null,
      };
      this.messages.set(id, message);
    }
  }

  async deleteTypingMessages(): Promise<void> {
    const messagesToDelete: string[] = [];
    this.messages.forEach((message, id) => {
      if (message.isTyping) {
        messagesToDelete.push(id);
      }
    });
    messagesToDelete.forEach(id => this.messages.delete(id));
  }

  // Helper method to clear all data
  async clearAll(): Promise<void> {
    this.users.clear();
    this.messages.clear();
  }

  // Clear messages by chat type
  async clearMessagesByChatType(chatType: string, userId?: string): Promise<void> {
    const messagesToDelete: string[] = [];
    this.messages.forEach((message, id) => {
      if (chatType === "private") {
        if (message.chatType === "private" && message.privateChatUserId === userId) {
          messagesToDelete.push(id);
        }
      } else if (chatType === "design") {
        if (message.chatType === "design") {
          messagesToDelete.push(id);
        }
      } else if (chatType === "wholesale") {
        if (message.chatType === "wholesale") {
          messagesToDelete.push(id);
        }
      } else if (chatType === "general") {
        if (message.chatType === "general" || message.chatType === null) {
          messagesToDelete.push(id);
        }
      }
    });
    messagesToDelete.forEach(id => this.messages.delete(id));
  }

  // AI Memory operations (simple in-memory implementation)
  async getMessageCount(chatType: string, userId?: string): Promise<number> {
    let count = 0;
    this.messages.forEach(message => {
      if (chatType === "private" && userId) {
        if (message.chatType === "private" && message.privateChatUserId === userId && !message.isTyping) {
          count++;
        }
      } else if (chatType === "general") {
        if ((message.chatType === "general" || message.chatType === null) && !message.isTyping) {
          count++;
        }
      }
    });
    return count;
  }

  async createSummary(insertSummary: InsertSummary): Promise<ConversationSummary> {
    const id = randomUUID();
    const summary: ConversationSummary = {
      ...insertSummary,
      id,
      userId: insertSummary.userId || null,
      createdAt: new Date(),
    };
    this.summaries.set(id, summary);
    return summary;
  }

  async getSummaries(chatType: string, userId?: string, limit: number = 10): Promise<ConversationSummary[]> {
    const filtered: ConversationSummary[] = [];
    this.summaries.forEach(summary => {
      if (chatType === "private" && userId) {
        if (summary.chatType === "private" && summary.userId === userId) {
          filtered.push(summary);
        }
      } else if (chatType === "general") {
        if (summary.chatType === "general") {
          filtered.push(summary);
        }
      }
    });
    return filtered.sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0)).slice(0, limit);
  }

  async getMessagesForSummary(chatType: string, startIndex: number, endIndex: number, userId?: string): Promise<MessageWithUser[]> {
    // Simple implementation - return all messages in range 
    const allMessages = Array.from(this.messages.values())
      .filter(message => {
        if (chatType === "private" && userId) {
          return message.chatType === "private" && message.privateChatUserId === userId && !message.isTyping;
        } else {
          return (message.chatType === "general" || message.chatType === null) && !message.isTyping;
        }
      })
      .sort((a, b) => a.timestamp!.getTime() - b.timestamp!.getTime())
      .slice(startIndex, endIndex + 1);

    return allMessages.map(message => ({ ...message, user: undefined }));
  }

  async getLastSummaryIndex(chatType: string, userId?: string): Promise<number> {
    const summaries = await this.getSummaries(chatType, userId, 1);
    return summaries.length > 0 ? summaries[0].endMessageIndex : 0;
  }

  // Task operations
  async createTask(insertTask: InsertTask): Promise<Task> {
    const id = randomUUID();
    const task: Task = {
      ...insertTask,
      id,
      title: insertTask.title,
      description: insertTask.description || null,
      status: insertTask.status || "pending",
      priority: insertTask.priority || "medium",
      assignedTo: insertTask.assignedTo || null,
      createdBy: insertTask.createdBy,
      dueDate: insertTask.dueDate ? new Date(insertTask.dueDate) : null,
      createdAt: new Date(),
      updatedAt: new Date(),
      relatedMessageId: insertTask.relatedMessageId || null,
      chatType: insertTask.chatType || "general",
    };
    this.tasks.set(id, task);
    return task;
  }

  async getTasks(chatType?: string, userId?: string): Promise<TaskWithUsers[]> {
    const tasksList = Array.from(this.tasks.values());
    const filtered = tasksList.filter(task => {
      if (chatType && task.chatType !== chatType) return false;
      if (userId && task.assignedTo !== userId && task.createdBy !== userId) return false;
      return true;
    });

    return filtered.map(task => ({
      ...task,
      assignedToUser: task.assignedTo ? this.users.get(task.assignedTo) : undefined,
      createdByUser: task.createdBy ? this.users.get(task.createdBy) : undefined,
    }));
  }

  async getTask(id: string): Promise<TaskWithUsers | undefined> {
    const task = this.tasks.get(id);
    if (!task) return undefined;

    return {
      ...task,
      assignedToUser: task.assignedTo ? this.users.get(task.assignedTo) : undefined,
      createdByUser: task.createdBy ? this.users.get(task.createdBy) : undefined,
    };
  }

  async updateTask(id: string, updates: Partial<InsertTask>): Promise<Task> {
    const task = this.tasks.get(id);
    if (!task) throw new Error("Task not found");

    const updatedTask: Task = {
      ...task,
      ...updates,
      updatedAt: new Date(),
      dueDate: updates.dueDate ? new Date(updates.dueDate) : task.dueDate,
    };
    this.tasks.set(id, updatedTask);
    return updatedTask;
  }

  async deleteTask(id: string): Promise<void> {
    this.tasks.delete(id);
  }

  async getTasksByStatus(status: string, chatType?: string): Promise<TaskWithUsers[]> {
    const tasksList = Array.from(this.tasks.values());
    const filtered = tasksList.filter(task => {
      if (task.status !== status) return false;
      if (chatType && task.chatType !== chatType) return false;
      return true;
    });

    return filtered.map(task => ({
      ...task,
      assignedToUser: task.assignedTo ? this.users.get(task.assignedTo) : undefined,
      createdByUser: task.createdBy ? this.users.get(task.createdBy) : undefined,
    }));
  }

  async getTasksByAssignee(assigneeId: string, chatType?: string): Promise<TaskWithUsers[]> {
    const tasksList = Array.from(this.tasks.values());
    const filtered = tasksList.filter(task => {
      if (task.assignedTo !== assigneeId) return false;
      if (chatType && task.chatType !== chatType) return false;
      return true;
    });

    return filtered.map(task => ({
      ...task,
      assignedToUser: task.assignedTo ? this.users.get(task.assignedTo) : undefined,
      createdByUser: task.createdBy ? this.users.get(task.createdBy) : undefined,
    }));
  }

  async getDesignMode(userId: string): Promise<DesignMode | undefined> {
    return this.designModes.get(userId);
  }

  async setDesignMode(userId: string, mode: "concept" | "prints"): Promise<DesignMode> {
    const designMode: DesignMode = {
      id: randomUUID(),
      userId,
      mode,
      updatedAt: new Date(),
    };
    this.designModes.set(userId, designMode);
    return designMode;
  }

  // Wholesale client operations for Memory Storage
  async createClient(insertClient: InsertWholesaleClient): Promise<WholesaleClient> {
    const id = randomUUID();
    const client: WholesaleClient = {
      ...insertClient,
      id,
      status: insertClient.status || null,
      businessType: insertClient.businessType || null,
      website: insertClient.website || null,
      contactEmail: insertClient.contactEmail || null,
      contactPhone: insertClient.contactPhone || null,
      fullAddress: insertClient.fullAddress || null,
      region: insertClient.region || null,
      companySize: insertClient.companySize || null,
      estimatedVolume: insertClient.estimatedVolume || null,
      priceSegment: insertClient.priceSegment || null,
      targetAudience: insertClient.targetAudience || null,
      foundingYear: insertClient.foundingYear ?? null,
      storeCount: insertClient.storeCount ?? null,
      revenue: insertClient.revenue || null,
      employeeCount: insertClient.employeeCount || null,
      foundBy: insertClient.foundBy || null,
      sourceUrl: insertClient.sourceUrl || null,
      notes: insertClient.notes || null,
      vkUserId: insertClient.vkUserId || null,
      vkConversationId: insertClient.vkConversationId || null,
      vkProfileUrl: insertClient.vkProfileUrl || null,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastContact: insertClient.lastContact ? new Date(insertClient.lastContact) : null,
      addedBy: insertClient.addedBy || null,
      socialMedia: insertClient.socialMedia || null,
      productCategories: insertClient.productCategories || null,
      salesChannels: insertClient.salesChannels || null,
      aiTags: insertClient.aiTags || null,
      isFromVk: insertClient.isFromVk ?? null,
    };
    this.clients.set(id, client);
    return client;
  }

  async getClient(id: string): Promise<WholesaleClientWithUser | undefined> {
    const client = this.clients.get(id);
    if (!client) return undefined;

    return {
      ...client,
      addedByUser: client.addedBy ? this.users.get(client.addedBy) : undefined,
    };
  }

  async getClients(
    limit: number = 100,
    filters?: {
      status?: string;
      region?: string;
      businessType?: string;
      search?: string;
    }
  ): Promise<WholesaleClientWithUser[]> {
    let clientsList = Array.from(this.clients.values());

    // Apply filters
    if (filters) {
      if (filters.status) {
        clientsList = clientsList.filter(client => client.status === filters.status);
      }
      if (filters.region) {
        clientsList = clientsList.filter(client => client.region === filters.region);
      }
      if (filters.businessType) {
        clientsList = clientsList.filter(client => client.businessType === filters.businessType);
      }
      if (filters.search) {
        const searchLower = filters.search.toLowerCase();
        clientsList = clientsList.filter(client =>
          client.companyName.toLowerCase().includes(searchLower) ||
          client.contactEmail?.toLowerCase().includes(searchLower) ||
          client.website?.toLowerCase().includes(searchLower)
        );
      }
    }

    // Sort by updatedAt desc and limit
    clientsList = clientsList
      .sort((a, b) => {
        const aTime = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
        const bTime = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
        return bTime - aTime;
      })
      .slice(0, limit);

    return clientsList.map(client => ({
      ...client,
      addedByUser: client.addedBy ? this.users.get(client.addedBy) : undefined,
    }));
  }

  async updateClient(id: string, updates: Partial<InsertWholesaleClient>): Promise<WholesaleClient> {
    const client = this.clients.get(id);
    if (!client) throw new Error("Client not found");

    const updatedClient: WholesaleClient = {
      ...client,
      ...updates,
      updatedAt: new Date(),
      lastContact: updates.lastContact ? new Date(updates.lastContact) : client.lastContact,
    };
    this.clients.set(id, updatedClient);
    return updatedClient;
  }

  async deleteClient(id: string): Promise<void> {
    this.clients.delete(id);
  }

  async deleteAllClients(): Promise<void> {
    this.clients.clear();
  }

  async getClientsByTag(tag: string): Promise<WholesaleClientWithUser[]> {
    const clientsList = Array.from(this.clients.values());
    const filtered = clientsList.filter(client =>
      client.aiTags?.includes(tag)
    );

    return filtered.map(client => ({
      ...client,
      addedByUser: client.addedBy ? this.users.get(client.addedBy) : undefined,
    }));
  }

  async searchClientsByUrl(url: string): Promise<WholesaleClient | undefined> {
    const clientsList = Array.from(this.clients.values());
    return clientsList.find(client => client.sourceUrl === url || client.website === url);
  }

  // VK Messages operations
  async createVkMessage(message: InsertVkMessage): Promise<VkMessage> {
    const id = randomUUID();
    const vkMessage: VkMessage = {
      ...message,
      id,
      text: message.text || null,
      isOutgoing: message.isOutgoing ?? null,
      conversationMessageId: message.conversationMessageId ?? null,
      isRead: message.isRead ?? null,
      isImportant: message.isImportant ?? null,
      leadScore: message.leadScore ?? null,
      extractedData: message.extractedData || null,
      aiAnalysis: message.aiAnalysis || null,
      attachments: message.attachments || null,
      createdAt: new Date(),
      syncedAt: new Date(),
    };
    this.vkMessages.set(id, vkMessage);
    return vkMessage;
  }

  async getVkMessages(limit: number = 50, vkUserId?: number): Promise<VkMessageWithContact[]> {
    let messages = Array.from(this.vkMessages.values());
    
    if (vkUserId) {
      messages = messages.filter(msg => msg.vkUserId === vkUserId);
    }
    
    messages = messages
      .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0))
      .slice(0, limit);

    return messages.map(message => ({
      ...message,
      contact: this.vkContacts.get(message.vkUserId),
    }));
  }

  async getVkMessage(id: string): Promise<VkMessage | undefined> {
    return this.vkMessages.get(id);
  }

  async updateVkMessage(id: string, updates: Partial<InsertVkMessage>): Promise<void> {
    const message = this.vkMessages.get(id);
    if (message) {
      const updatedMessage = { ...message, ...updates };
      this.vkMessages.set(id, updatedMessage);
    }
  }

  async deleteVkMessage(id: string): Promise<void> {
    this.vkMessages.delete(id);
  }

  async deleteAllVkMessages(): Promise<void> {
    this.vkMessages.clear();
  }

  async upsertVkMessage(message: InsertVkMessage): Promise<VkMessage> {
    const existingMessage = Array.from(this.vkMessages.values()).find(m => m.vkMessageId === message.vkMessageId);
    
    if (existingMessage) {
      // Update existing message
      const updatedMessage = { 
        ...existingMessage, 
        ...message,
        attachments: message.attachments || null,
        syncedAt: new Date()
      };
      this.vkMessages.set(existingMessage.id, updatedMessage);
      return updatedMessage;
    } else {
      // Create new message
      const id = crypto.randomUUID();
      const vkMessage: VkMessage = {
        id,
        ...message,
        text: message.text || null,
        isOutgoing: message.isOutgoing ?? null,
        conversationMessageId: message.conversationMessageId ?? null,
        isRead: message.isRead ?? null,
        isImportant: message.isImportant ?? null,
        leadScore: message.leadScore ?? null,
        extractedData: message.extractedData || null,
        aiAnalysis: message.aiAnalysis || null,
        attachments: message.attachments || null,
        createdAt: new Date(),
        syncedAt: new Date(),
      };
      this.vkMessages.set(id, vkMessage);
      return vkMessage;
    }
  }

  async getVkMessageByMessageId(vkMessageId: number): Promise<VkMessage | undefined> {
    return Array.from(this.vkMessages.values()).find(m => m.vkMessageId === vkMessageId);
  }

  async getVkMessageCountByUserId(vkUserId: number): Promise<number> {
    return Array.from(this.vkMessages.values()).filter(m => m.vkUserId === vkUserId).length;
  }

  async getVkMessagesByUserId(vkUserId: number): Promise<VkMessageWithContact[]> {
    const messages = Array.from(this.vkMessages.values())
      .filter(msg => msg.vkUserId === vkUserId)
      .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));

    return messages.map(message => ({
      ...message,
      contact: this.vkContacts.get(message.vkUserId),
    }));
  }

  async getUnreadVkMessages(): Promise<VkMessageWithContact[]> {
    const messages = Array.from(this.vkMessages.values())
      .filter(msg => !msg.isRead)
      .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));

    // Group messages by contact and return only the latest message for each contact
    const messagesByContact = new Map<number, VkMessage>();
    
    for (const message of messages) {
      if (!messagesByContact.has(message.vkUserId)) {
        messagesByContact.set(message.vkUserId, message);
      }
    }

    // Return one message per contact with contact info
    return Array.from(messagesByContact.values()).map(message => ({
      ...message,
      contact: this.vkContacts.get(message.vkUserId),
    })).filter(message => message.contact); // Only return messages with existing contacts
  }

  async getHotLeadMessages(): Promise<VkMessageWithContact[]> {
    const messages = Array.from(this.vkMessages.values())
      .filter(msg => msg.leadScore && msg.leadScore >= 70)
      .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));

    return messages.map(message => ({
      ...message,
      contact: this.vkContacts.get(message.vkUserId),
    })).filter(message => message.contact); // Only return messages with existing contacts
  }

  // VK Contacts operations
  async createVkContact(contact: InsertVkContact): Promise<VkContact> {
    const id = randomUUID();
    const vkContact: VkContact = {
      ...contact,
      id,
      firstName: contact.firstName || null,
      lastName: contact.lastName || null,
      screenName: contact.screenName || null,
      photo: contact.photo || null,
      city: contact.city || null,
      country: contact.country || null,
      lastMessageDate: contact.lastMessageDate ? new Date(contact.lastMessageDate) : null,
      messageCount: contact.messageCount ?? null,
      leadStatus: contact.leadStatus || null,
      businessPotential: contact.businessPotential || null,
      estimatedOrderValue: contact.estimatedOrderValue || null,
      tags: contact.tags || null,
      notes: contact.notes || null,
      wholesaleClientId: contact.wholesaleClientId || null,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSyncAt: new Date(),
    };
    this.vkContacts.set(contact.vkUserId, vkContact);
    return vkContact;
  }

  async getVkContacts(limit: number = 50): Promise<VkContactWithClient[]> {
    const contacts = Array.from(this.vkContacts.values())
      .sort((a, b) => (b.updatedAt?.getTime() || 0) - (a.updatedAt?.getTime() || 0))
      .slice(0, limit);

    return contacts.map(contact => ({
      ...contact,
      wholesaleClient: Array.from(this.clients.values()).find(client => 
        client.socialMedia?.some(social => social.includes(contact.vkUserId.toString()))
      ),
    }));
  }

  async getVkContact(vkUserId: number): Promise<VkContactWithClient | undefined> {
    const contact = this.vkContacts.get(vkUserId);
    if (!contact) return undefined;

    return {
      ...contact,
      wholesaleClient: Array.from(this.clients.values()).find(client => 
        client.socialMedia?.some(social => social.includes(vkUserId.toString()))
      ),
    };
  }

  async updateVkContact(vkUserId: number, updates: Partial<InsertVkContact>): Promise<void> {
    const contact = this.vkContacts.get(vkUserId);
    if (contact) {
      const updatedContact = { 
        ...contact, 
        ...updates, 
        updatedAt: new Date() 
      };
      this.vkContacts.set(vkUserId, updatedContact);
    }
  }

  async deleteVkContact(vkUserId: number): Promise<void> {
    this.vkContacts.delete(vkUserId);
  }

  async getVkContactsByLeadStatus(status: string): Promise<VkContactWithClient[]> {
    const contacts = Array.from(this.vkContacts.values())
      .filter(contact => contact.leadStatus === status)
      .sort((a, b) => (b.updatedAt?.getTime() || 0) - (a.updatedAt?.getTime() || 0));

    return contacts.map(contact => ({
      ...contact,
      wholesaleClient: Array.from(this.clients.values()).find(client => 
        client.socialMedia?.some(social => social.includes(contact.vkUserId.toString()))
      ),
    }));
  }

  async searchVkContactsByName(searchQuery: string): Promise<VkContactWithClient[]> {
    const query = searchQuery.toLowerCase().trim();
    const contacts = Array.from(this.vkContacts.values())
      .filter(contact => {
        const fullName = `${contact.firstName || ''} ${contact.lastName || ''}`.toLowerCase();
        const screenName = (contact.screenName || '').toLowerCase();
        return fullName.includes(query) || screenName.includes(query);
      })
      .sort((a, b) => (b.updatedAt?.getTime() || 0) - (a.updatedAt?.getTime() || 0));

    return contacts.map(contact => ({
      ...contact,
      wholesaleClient: Array.from(this.clients.values()).find(client => 
        client.socialMedia?.some(social => social.includes(contact.vkUserId.toString()))
      ),
    }));
  }

  async upsertVkContact(contact: InsertVkContact): Promise<VkContact> {
    const existingContact = this.vkContacts.get(contact.vkUserId);
    
    if (existingContact) {
      // Update existing contact
      const updatedContact = { 
        ...existingContact, 
        ...contact, 
        updatedAt: new Date() 
      };
      this.vkContacts.set(contact.vkUserId, updatedContact);
      return updatedContact;
    } else {
      // Create new contact
      const vkContact: VkContact = {
        id: crypto.randomUUID(),
        ...contact,
        firstName: contact.firstName || null,
        lastName: contact.lastName || null,
        screenName: contact.screenName || null,
        photo: contact.photo || null,
        city: contact.city || null,
        country: contact.country || null,
        lastMessageDate: contact.lastMessageDate ? new Date(contact.lastMessageDate) : null,
        messageCount: contact.messageCount ?? null,
        leadStatus: contact.leadStatus || null,
        businessPotential: contact.businessPotential || null,
        estimatedOrderValue: contact.estimatedOrderValue || null,
        tags: contact.tags || null,
        notes: contact.notes || null,
        wholesaleClientId: contact.wholesaleClientId || null,
        lastSyncAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      this.vkContacts.set(contact.vkUserId, vkContact);
      return vkContact;
    }
  }

  // VK Integration Settings operations
  async createVkIntegrationSettings(settings: InsertVkIntegrationSettings): Promise<VkIntegrationSettings> {
    const id = randomUUID();
    const vkSettings: VkIntegrationSettings = {
      ...settings,
      id,
      isActive: settings.isActive ?? null,
      lastSyncAt: settings.lastSyncAt ?? null,
      accessToken: settings.accessToken || null,
      syncInterval: settings.syncInterval ?? null,
      autoReplyEnabled: settings.autoReplyEnabled ?? null,
      autoReplyTemplate: settings.autoReplyTemplate || null,
      notificationsEnabled: settings.notificationsEnabled ?? null,
      leadScoringEnabled: settings.leadScoringEnabled ?? null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.vkSettings.set(settings.userId, vkSettings);
    return vkSettings;
  }

  async getVkIntegrationSettings(userId: string): Promise<VkIntegrationSettings | undefined> {
    return this.vkSettings.get(userId);
  }

  async updateVkIntegrationSettings(userId: string, updates: Partial<InsertVkIntegrationSettings>): Promise<void> {
    const settings = this.vkSettings.get(userId);
    if (settings) {
      const updatedSettings = { 
        ...settings, 
        ...updates, 
        updatedAt: new Date() 
      };
      this.vkSettings.set(userId, updatedSettings);
    }
  }

  async deleteVkIntegrationSettings(userId: string): Promise<void> {
    this.vkSettings.delete(userId);
  }

  // VK Message Templates
  async createVkMessageTemplate(template: InsertVkMessageTemplate): Promise<VkMessageTemplate> {
    const id = randomUUID();
    const now = new Date();
    const vkTemplate: VkMessageTemplate = {
      id,
      ...template,
      isActive: template.isActive ?? null,
      tags: template.tags || null,
      category: template.category || null,
      sortOrder: template.sortOrder || null,
      usageCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.vkTemplates.set(id, vkTemplate);
    return vkTemplate;
  }

  async getVkMessageTemplates(userId: string): Promise<VkMessageTemplate[]> {
    return Array.from(this.vkTemplates.values())
      .filter(template => template.userId === userId && template.isActive)
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  }

  async getVkMessageTemplate(id: string): Promise<VkMessageTemplate | undefined> {
    return this.vkTemplates.get(id);
  }

  async updateVkMessageTemplate(id: string, updates: Partial<InsertVkMessageTemplate>): Promise<void> {
    const existing = this.vkTemplates.get(id);
    if (existing) {
      this.vkTemplates.set(id, {
        ...existing,
        ...updates,
        updatedAt: new Date(),
      });
    }
  }

  async deleteVkMessageTemplate(id: string): Promise<void> {
    this.vkTemplates.delete(id);
  }

  async incrementTemplateUsage(id: string): Promise<void> {
    const existing = this.vkTemplates.get(id);
    if (existing) {
      this.vkTemplates.set(id, {
        ...existing,
        usageCount: (existing.usageCount || 0) + 1,
        updatedAt: new Date(),
      });
    }
  }

  // Brand Knowledge operations - not fully implemented in memory storage
  async createBrandKnowledge(knowledge: InsertBrandKnowledge): Promise<BrandKnowledge> {
    const id = randomUUID();
    const item: BrandKnowledge = {
      ...knowledge,
      id,
      subCategory: knowledge.subCategory || null,
      source: knowledge.source || null,
      sourceType: knowledge.sourceType || null,
      lastVerified: knowledge.lastVerified ? new Date(knowledge.lastVerified) : null,
      isActive: knowledge.isActive !== false,
      confidence: knowledge.confidence || 90,
      tags: knowledge.tags || null,
      relatedUrls: knowledge.relatedUrls || null,
      updatedBy: knowledge.updatedBy || null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.brandKnowledge.set(id, item);
    return item;
  }

  async getBrandKnowledge(id: string): Promise<BrandKnowledge | undefined> {
    return this.brandKnowledge.get(id);
  }

  async getBrandKnowledgeByCategory(category: string, subCategory?: string): Promise<BrandKnowledge[]> {
    return Array.from(this.brandKnowledge.values())
      .filter(k => k.category === category && (!subCategory || k.subCategory === subCategory))
      .filter(k => k.isActive);
  }

  async getAllBrandKnowledge(limit = 100): Promise<BrandKnowledge[]> {
    return Array.from(this.brandKnowledge.values())
      .filter(k => k.isActive)
      .slice(0, limit);
  }

  async searchBrandKnowledge(query: string): Promise<BrandKnowledge[]> {
    const searchTerm = query.toLowerCase();
    return Array.from(this.brandKnowledge.values())
      .filter(k => k.isActive && 
        (k.title.toLowerCase().includes(searchTerm) || 
         k.content.toLowerCase().includes(searchTerm) ||
         k.tags?.some(tag => tag.toLowerCase().includes(searchTerm))
        ));
  }

  async updateBrandKnowledge(id: string, updates: Partial<InsertBrandKnowledge>): Promise<void> {
    const existing = this.brandKnowledge.get(id);
    if (existing) {
      this.brandKnowledge.set(id, {
        ...existing,
        ...updates,
        updatedAt: new Date(),
      });
    }
  }

  async deleteBrandKnowledge(id: string): Promise<void> {
    this.brandKnowledge.delete(id);
  }

  // Brand Products operations
  async createBrandProduct(product: InsertBrandProduct): Promise<BrandProduct> {
    const id = randomUUID();
    const item: BrandProduct = {
      ...product,
      id,
      description: product.description || null,
      categoryId: product.categoryId || null,
      subCategoryId: product.subCategoryId || null,
      materials: product.materials || null,
      colors: product.colors || null,
      sizes: product.sizes || null,
      features: product.features || null,
      targetAudience: product.targetAudience || null,
      season: product.season || null,
      collection: product.collection || null,
      images: product.images || null,
      isActive: product.isActive !== false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.brandProducts.set(id, item);
    return item;
  }

  async getBrandProduct(id: string): Promise<BrandProduct | undefined> {
    return this.brandProducts.get(id);
  }

  async getBrandProducts(limit = 100): Promise<BrandProductWithPrices[]> {
    const products = Array.from(this.brandProducts.values())
      .filter(p => p.isActive)
      .slice(0, limit);
    
    return products.map(product => ({
      ...product,
      prices: Array.from(this.brandPrices.values())
        .filter(price => price.productId === product.id && price.isActive)
    }));
  }

  async getBrandProductsByCategory(category: string): Promise<BrandProductWithPrices[]> {
    const products = Array.from(this.brandProducts.values())
      .filter(p => p.isActive && p.categoryId === category);
    
    return products.map(product => ({
      ...product,
      prices: Array.from(this.brandPrices.values())
        .filter(price => price.productId === product.id && price.isActive)
    }));
  }

  async searchBrandProducts(query: string): Promise<BrandProductWithPrices[]> {
    const searchTerm = query.toLowerCase();
    const products = Array.from(this.brandProducts.values())
      .filter(p => p.isActive && 
        (p.name.toLowerCase().includes(searchTerm) || 
         p.description?.toLowerCase().includes(searchTerm))
      );
    
    return products.map(product => ({
      ...product,
      prices: Array.from(this.brandPrices.values())
        .filter(price => price.productId === product.id && price.isActive)
    }));
  }

  async updateBrandProduct(id: string, updates: Partial<InsertBrandProduct>): Promise<void> {
    const existing = this.brandProducts.get(id);
    if (existing) {
      this.brandProducts.set(id, {
        ...existing,
        ...updates,
        updatedAt: new Date(),
      });
    }
  }

  async deleteBrandProduct(id: string): Promise<void> {
    this.brandProducts.delete(id);
  }

  // Brand Prices operations - simplified stubs for memory storage
  async createBrandPrice(price: InsertBrandPrice): Promise<BrandPrice> {
    throw new Error("Brand prices not fully implemented in memory storage - use database storage");
  }

  async getBrandPrice(id: string): Promise<BrandPrice | undefined> {
    return this.brandPrices.get(id);
  }

  async getBrandPrices(limit = 100): Promise<BrandPriceWithProduct[]> {
    throw new Error("Brand prices not fully implemented in memory storage - use database storage");
  }

  async getBrandPricesByType(priceType: string): Promise<BrandPriceWithProduct[]> {
    throw new Error("Brand prices not fully implemented in memory storage - use database storage");
  }

  async getBrandPricesByProduct(productId: string): Promise<BrandPrice[]> {
    return Array.from(this.brandPrices.values())
      .filter(p => p.productId === productId && p.isActive);
  }

  async updateBrandPrice(id: string, updates: Partial<InsertBrandPrice>): Promise<void> {
    throw new Error("Brand prices not fully implemented in memory storage - use database storage");
  }

  async deleteBrandPrice(id: string): Promise<void> {
    this.brandPrices.delete(id);
  }

  // Brand Categories operations - simplified stubs
  async createBrandCategory(category: InsertBrandCategory): Promise<BrandCategory> {
    throw new Error("Brand categories not fully implemented in memory storage - use database storage");
  }

  async getBrandCategory(id: string): Promise<BrandCategory | undefined> {
    return this.brandCategories.get(id);
  }

  async getBrandCategories(): Promise<BrandCategoryWithChildren[]> {
    throw new Error("Brand categories not fully implemented in memory storage - use database storage");
  }

  async getBrandCategoriesByLevel(level: number): Promise<BrandCategory[]> {
    return Array.from(this.brandCategories.values())
      .filter(c => c.level === level && c.isActive);
  }

  async updateBrandCategory(id: string, updates: Partial<InsertBrandCategory>): Promise<void> {
    throw new Error("Brand categories not fully implemented in memory storage - use database storage");
  }

  async deleteBrandCategory(id: string): Promise<void> {
    this.brandCategories.delete(id);
  }

  // Brand Analysis History operations - simplified stubs
  async createBrandAnalysisHistory(analysis: InsertBrandAnalysisHistory): Promise<BrandAnalysisHistory> {
    throw new Error("Brand analysis history not fully implemented in memory storage - use database storage");
  }

  async getBrandAnalysisHistory(id: string): Promise<BrandAnalysisHistory | undefined> {
    return this.brandAnalysisHistory.get(id);
  }

  async getBrandAnalysisHistoryByType(analysisType: string, limit = 10): Promise<BrandAnalysisHistory[]> {
    return Array.from(this.brandAnalysisHistory.values())
      .filter(a => a.analysisType === analysisType)
      .slice(0, limit);
  }

  async getLatestBrandAnalysis(analysisType?: string): Promise<BrandAnalysisHistory | undefined> {
    const analyses = Array.from(this.brandAnalysisHistory.values())
      .filter(a => !analysisType || a.analysisType === analysisType)
      .sort((a, b) => (b.createdAt ? new Date(b.createdAt).getTime() : 0) - (a.createdAt ? new Date(a.createdAt).getTime() : 0));
    return analyses[0];
  }

  async updateBrandAnalysisHistory(id: string, updates: Partial<InsertBrandAnalysisHistory>): Promise<void> {
    throw new Error("Brand analysis history not fully implemented in memory storage - use database storage");
  }

  async deleteBrandAnalysisHistory(id: string): Promise<void> {
    this.brandAnalysisHistory.delete(id);
  }

  // Wholesale Credentials operations - stubs (use database storage)
  async createWholesiteCredentials(credentials: InsertWholesiteCredentials): Promise<WholesiteCredentials> {
    throw new Error("Wholesale credentials not implemented in memory storage - use database storage");
  }

  async getWholesiteCredentials(id: string): Promise<WholesiteCredentials | undefined> {
    return this.wholesiteCredentials.get(id);
  }

  async getWholesiteCredentialsByUser(userId: string): Promise<WholesiteCredentials[]> {
    return Array.from(this.wholesiteCredentials.values()).filter(c => c.userId === userId);
  }

  async getWholesiteCredentialsByWebsite(userId: string, websiteUrl: string): Promise<WholesiteCredentials | undefined> {
    return Array.from(this.wholesiteCredentials.values()).find(c => c.userId === userId && c.websiteUrl === websiteUrl);
  }

  async updateWholesiteCredentials(id: string, updates: Partial<InsertWholesiteCredentials>): Promise<WholesiteCredentials | null> {
    throw new Error("Wholesale credentials not implemented in memory storage - use database storage");
  }

  async deleteWholesiteCredentials(id: string): Promise<void> {
    this.wholesiteCredentials.delete(id);
  }

  // Wholesale Sync History operations - stubs (use database storage)
  async createWholesiteSyncHistory(sync: InsertWholesiteSyncHistory): Promise<WholesiteSyncHistory> {
    throw new Error("Wholesale sync history not implemented in memory storage - use database storage");
  }

  async getWholesiteSyncHistory(id: string): Promise<WholesiteSyncHistory | undefined> {
    return this.wholesiteSyncHistory.get(id);
  }

  async getWholesiteSyncHistoryByCredentials(credentialsId: string, limit = 10): Promise<WholesiteSyncHistory[]> {
    return Array.from(this.wholesiteSyncHistory.values())
      .filter(s => s.credentialsId === credentialsId)
      .slice(0, limit);
  }

  async getLatestWholesiteSync(credentialsId: string): Promise<WholesiteSyncHistory | undefined> {
    const syncs = Array.from(this.wholesiteSyncHistory.values())
      .filter(s => s.credentialsId === credentialsId)
      .sort((a, b) => (b.createdAt ? new Date(b.createdAt).getTime() : 0) - (a.createdAt ? new Date(a.createdAt).getTime() : 0));
    return syncs[0];
  }

  async updateWholesiteSyncHistory(id: string, updates: Partial<InsertWholesiteSyncHistory>): Promise<WholesiteSyncHistory | null> {
    throw new Error("Wholesale sync history not implemented in memory storage - use database storage");
  }

  async deleteWholesiteSyncHistory(id: string): Promise<void> {
    this.wholesiteSyncHistory.delete(id);
  }

  // Wholesale Products operations - stubs (use database storage)
  async createWholesiteProduct(product: InsertWholesiteProduct): Promise<WholesiteProduct> {
    throw new Error("Wholesale products not implemented in memory storage - use database storage");
  }

  async getWholesiteProduct(id: string): Promise<WholesiteProduct | undefined> {
    return this.wholesiteProducts.get(id);
  }

  async getWholesiteProductsByCredentials(credentialsId: string, limit = 100): Promise<WholesiteProduct[]> {
    return Array.from(this.wholesiteProducts.values())
      .filter(p => p.credentialsId === credentialsId)
      .slice(0, limit);
  }

  async getWholesiteProductBySku(credentialsId: string, wholesiteSku: string): Promise<WholesiteProduct | undefined> {
    return Array.from(this.wholesiteProducts.values())
      .find(p => p.credentialsId === credentialsId && p.wholesiteSku === wholesiteSku);
  }

  async searchWholesiteProducts(credentialsId: string, query: string): Promise<WholesiteProduct[]> {
    const lowercaseQuery = query.toLowerCase();
    return Array.from(this.wholesiteProducts.values())
      .filter(p => 
        p.credentialsId === credentialsId && 
        (p.wholesiteName.toLowerCase().includes(lowercaseQuery) ||
         (p.wholesiteSku && p.wholesiteSku.toLowerCase().includes(lowercaseQuery)))
      );
  }

  async updateWholesiteProduct(id: string, updates: Partial<InsertWholesiteProduct>): Promise<WholesiteProduct | null> {
    throw new Error("Wholesale products not implemented in memory storage - use database storage");
  }

  async deleteWholesiteProduct(id: string): Promise<void> {
    this.wholesiteProducts.delete(id);
  }

  async deleteWholesiteProductsByCredentials(credentialsId: string): Promise<void> {
    for (const [id, product] of Array.from(this.wholesiteProducts.entries())) {
      if (product.credentialsId === credentialsId) {
        this.wholesiteProducts.delete(id);
      }
    }
  }

  // Wholesale Session operations
  async createWholesaleSession(insertSession: InsertWholesaleSession): Promise<WholesaleSession> {
    const id = randomUUID();
    const now = new Date();
    const expiresAt = insertSession.expiresAt || new Date(now.getTime() + 30 * 60 * 1000); // 30 minutes by default
    
    const session: WholesaleSession = {
      id,
      userId: insertSession.userId,
      lastSearchQuery: insertSession.lastSearchQuery || null,
      foundProducts: insertSession.foundProducts || null,
      currentFocusProduct: insertSession.currentFocusProduct || null,
      sessionStartTime: now,
      lastActivityTime: now,
      expiresAt,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    
    // Remove existing active session for this user
    await this.expireWholesaleSession(insertSession.userId);
    
    // Store new session by userId for easy lookup
    this.wholesaleSessions.set(insertSession.userId, session);
    return session;
  }

  async getActiveWholesaleSession(userId: string): Promise<WholesaleSession | undefined> {
    const session = this.wholesaleSessions.get(userId);
    if (!session || !session.isActive || new Date() > session.expiresAt) {
      if (session) {
        this.wholesaleSessions.delete(userId);
      }
      return undefined;
    }
    return session;
  }

  async updateWholesaleSession(userId: string, updates: Partial<InsertWholesaleSession>): Promise<WholesaleSession | null> {
    const session = await this.getActiveWholesaleSession(userId);
    if (!session) return null;
    
    const updatedSession: WholesaleSession = {
      ...session,
      ...updates,
      lastActivityTime: new Date(),
      updatedAt: new Date(),
    };
    
    this.wholesaleSessions.set(userId, updatedSession);
    return updatedSession;
  }

  async expireWholesaleSession(userId: string): Promise<void> {
    this.wholesaleSessions.delete(userId);
  }

  async cleanExpiredWholesaleSessions(): Promise<void> {
    const now = new Date();
    for (const [userId, session] of Array.from(this.wholesaleSessions.entries())) {
      if (!session.isActive || now > session.expiresAt) {
        this.wholesaleSessions.delete(userId);
      }
    }
  }
}

// PostgreSQL Storage Implementation
export class PostgresStorage implements IStorage {
  private db: ReturnType<typeof drizzle>;

  // Функция для конвертации PostgreSQL массивов в JavaScript массивы
  private convertPgArrayToJs(value: any): string[] | null {
    if (value == null) return null;
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
      // PostgreSQL массив в формате: {element1,element2} или {}
      if (value.startsWith('{') && value.endsWith('}')) {
        if (value === '{}') return []; // Пустой массив
        // Убираем скобки и разделяем по запятым
        const content = value.slice(1, -1);
        return content.split(',').map(item => item.trim());
      }
    }
    return null;
  }

  constructor() {
    if (!process.env.DATABASE_URL) {
      throw new Error("DATABASE_URL environment variable is required");
    }
    const sql = neon(process.env.DATABASE_URL);
    this.db = drizzle(sql);
  }

  async getUser(id: string): Promise<User | undefined> {
    const result = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return result[0];
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const result = await this.db.select().from(users).where(eq(users.username, username)).limit(1);
    return result[0];
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    // Hash password before storing
    const hashedPassword = await bcrypt.hash(insertUser.password, 10);
    
    const result = await this.db.insert(users).values({
      ...insertUser,
      password: hashedPassword
    }).returning();
    return result[0];
  }

  async updateUserOnlineStatus(id: string, isOnline: boolean): Promise<void> {
    await this.db.update(users)
      .set({ isOnline, lastSeen: new Date() })
      .where(eq(users.id, id));
  }

  // Clean up users who haven't been seen for more than 5 minutes
  async cleanStaleOnlineUsers(): Promise<void> {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    
    await this.db.update(users)
      .set({ isOnline: false })
      .where(
        and(
          eq(users.isOnline, true),
          lt(users.lastSeen, fiveMinutesAgo)
        )
      );
  }

  async updateUserInteractions(id: string): Promise<void> {
    await this.db.update(users).set({ 
      totalInteractions: sql`${users.totalInteractions} + 1`
    }).where(eq(users.id, id));
  }

  async getAllUsers(): Promise<User[]> {
    return await this.db.select().from(users);
  }

  async updateUser(id: string, updates: Partial<InsertUser>): Promise<User | null> {
    try {
      // Hash password if it's being updated
      let updatedData = { ...updates };
      if (updates.password) {
        const hashedPassword = await bcrypt.hash(updates.password, 10);
        updatedData.password = hashedPassword;
      }

      const result = await this.db.update(users)
        .set(updatedData)
        .where(eq(users.id, id))
        .returning();
      
      return result[0] || null;
    } catch (error) {
      console.error('Error updating user:', error);
      return null;
    }
  }

  async updateUserLastLogin(id: string): Promise<void> {
    await this.db.update(users)
      .set({ lastLogin: new Date() })
      .where(eq(users.id, id));
  }

  // Authentication methods for PostgreSQL
  async authenticateUser(username: string, password: string): Promise<User | null> {
    const user = await this.getUserByUsername(username);
    if (user && user.isActive) {
      const isPasswordValid = await bcrypt.compare(password, user.password);
      if (isPasswordValid) {
        return user;
      }
    }
    return null;
  }

  async createUserSession(userId: string, sessionToken: string, expiresAt: Date): Promise<void> {
    await this.db.insert(userSessions).values({
      userId,
      sessionToken,
      expiresAt
    });
  }

  async getUserBySessionToken(sessionToken: string): Promise<User | null> {
    const result = await this.db
      .select({
        user: users
      })
      .from(userSessions)
      .innerJoin(users, eq(userSessions.userId, users.id))
      .where(and(
        eq(userSessions.sessionToken, sessionToken),
        sql`${userSessions.expiresAt} > NOW()`
      ))
      .limit(1);
    
    return result.length > 0 ? result[0].user : null;
  }

  async deleteUserSession(sessionToken: string): Promise<void> {
    await this.db.delete(userSessions).where(eq(userSessions.sessionToken, sessionToken));
  }

  async cleanExpiredSessions(): Promise<void> {
    await this.db.delete(userSessions).where(sql`${userSessions.expiresAt} < NOW()`);
  }

  async createMessage(insertMessage: InsertMessage): Promise<Message> {
    const result = await this.db.insert(messages).values(insertMessage).returning();
    return result[0];
  }

  async getMessage(id: string): Promise<Message | undefined> {
    const result = await this.db
      .select()
      .from(messages)
      .where(eq(messages.id, id))
      .limit(1);
    
    return result[0] || undefined;
  }

  async getMessages(limit: number = 50, chatType: string = "general", userId?: string): Promise<MessageWithUser[]> {
    let baseQuery = this.db
      .select({
        id: messages.id,
        content: messages.content,
        userId: messages.userId,
        isAI: messages.isAI,
        timestamp: messages.timestamp,
        isTyping: messages.isTyping,
        chatType: messages.chatType,
        privateChatUserId: messages.privateChatUserId,
        attachments: messages.attachments,
        attachmentTypes: messages.attachmentTypes,
        attachmentNames: messages.attachmentNames,
        originalImageUrl: messages.originalImageUrl,
        editPrompt: messages.editPrompt,
        user: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          role: users.role,
          avatar: users.avatar,
          isOnline: users.isOnline,
          lastSeen: users.lastSeen,
        }
      })
      .from(messages)
      .leftJoin(users, eq(messages.userId, users.id));

    let conditions = [eq(messages.isTyping, false)];

    // КРИТИЧНО: Фильтрация по пользователям для безопасности - исправлено!
    if (userId && (chatType === "design" || chatType === "wholesale")) {
      // Для персональных чатов (design/wholesale): только сообщения пользователя и его AI ответы
      const userFilter = or(
        eq(messages.userId, userId),
        and(eq(messages.isAI, true), eq(messages.privateChatUserId, userId))
      );
      if (userFilter) {
        conditions.push(userFilter);
      }
    } else if (userId && chatType !== "general") {
      // Для других типов чатов (например, private): только сообщения пользователя
      const userFilter = eq(messages.userId, userId);
      conditions.push(userFilter);
    }

    if (chatType === "private" && userId) {
      conditions.push(eq(messages.chatType, "private"));
      conditions.push(eq(messages.privateChatUserId, userId));
    } else if (chatType === "design") {
      conditions.push(eq(messages.chatType, "design"));
    } else if (chatType === "wholesale") {
      conditions.push(eq(messages.chatType, "wholesale"));
    } else {
      conditions.push(eq(messages.chatType, "general"));
    }

    const result = await baseQuery
      .where(and(...conditions))
      .orderBy(desc(messages.timestamp))
      .limit(limit);

    return result.reverse().map(row => ({
      id: row.id,
      content: row.content,
      userId: row.userId,
      isAI: row.isAI,
      timestamp: row.timestamp,
      isTyping: row.isTyping,
      chatType: row.chatType,
      privateChatUserId: row.privateChatUserId,
      // ИСПРАВЛЕНИЕ: Преобразуем PostgreSQL массивы в JavaScript массивы
      attachments: this.convertPgArrayToJs(row.attachments),
      attachmentTypes: this.convertPgArrayToJs(row.attachmentTypes),
      attachmentNames: this.convertPgArrayToJs(row.attachmentNames),
      originalImageUrl: row.originalImageUrl,
      editPrompt: row.editPrompt,
      user: row.user?.id ? row.user as User : undefined
    }));
  }

  async updateMessage(id: string, updates: Partial<InsertMessage>): Promise<void> {
    await this.db.update(messages)
      .set(updates)
      .where(eq(messages.id, id));
  }

  async updateMessageTyping(userId: string, isTyping: boolean): Promise<void> {
    // Remove existing typing messages for this user
    await this.db.delete(messages).where(and(
      eq(messages.userId, userId),
      eq(messages.isTyping, true)
    ));

    // Add new typing message if typing
    if (isTyping) {
      await this.db.insert(messages).values({
        content: "",
        userId,
        isAI: false,
        isTyping: true,
        chatType: "general",
        privateChatUserId: null,
      });
    }
  }

  async deleteTypingMessages(): Promise<void> {
    await this.db.delete(messages).where(eq(messages.isTyping, true));
  }

  async clearAll(): Promise<void> {
    await this.db.delete(messages);
    await this.db.delete(users);
  }

  async clearMessagesByChatType(chatType: string, userId?: string): Promise<void> {
    if (chatType === "private" && userId) {
      await this.db.delete(messages).where(and(
        eq(messages.chatType, "private"),
        eq(messages.privateChatUserId, userId)
      ));
    } else if (chatType === "design") {
      await this.db.delete(messages).where(eq(messages.chatType, "design"));
    } else if (chatType === "wholesale") {
      await this.db.delete(messages).where(eq(messages.chatType, "wholesale"));
    } else if (chatType === "general") {
      await this.db.delete(messages).where(eq(messages.chatType, "general"));
    }
  }

  // AI Memory operations for PostgreSQL
  async getMessageCount(chatType: string, userId?: string): Promise<number> {
    let conditions = [eq(messages.isTyping, false)];
    
    if (chatType === "private" && userId) {
      conditions.push(eq(messages.chatType, "private"));
      conditions.push(eq(messages.privateChatUserId, userId));
    } else if (chatType === "design") {
      conditions.push(eq(messages.chatType, "design"));
    } else {
      conditions.push(eq(messages.chatType, "general"));
    }

    const result = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(messages)
      .where(and(...conditions));

    return Number(result[0]?.count || 0);
  }

  async createSummary(insertSummary: InsertSummary): Promise<ConversationSummary> {
    const result = await this.db.insert(conversationSummaries).values({
      ...insertSummary,
      userId: insertSummary.userId || null
    }).returning();
    return result[0];
  }

  async getSummaries(chatType: string, userId?: string, limit: number = 10): Promise<ConversationSummary[]> {
    let conditions = [eq(conversationSummaries.chatType, chatType)];
    
    if (chatType === "private" && userId) {
      conditions.push(eq(conversationSummaries.userId, userId));
    }

    return await this.db
      .select()
      .from(conversationSummaries)
      .where(and(...conditions))
      .orderBy(desc(conversationSummaries.createdAt))
      .limit(limit);
  }

  async getMessagesForSummary(chatType: string, startIndex: number, endIndex: number, userId?: string): Promise<MessageWithUser[]> {
    let baseQuery = this.db
      .select({
        id: messages.id,
        content: messages.content,
        userId: messages.userId,
        isAI: messages.isAI,
        timestamp: messages.timestamp,
        isTyping: messages.isTyping,
        chatType: messages.chatType,
        privateChatUserId: messages.privateChatUserId,
        attachments: messages.attachments,
        attachmentTypes: messages.attachmentTypes,
        attachmentNames: messages.attachmentNames,
        originalImageUrl: messages.originalImageUrl,
        editPrompt: messages.editPrompt,
        user: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          role: users.role,
          avatar: users.avatar,
          isOnline: users.isOnline,
          lastSeen: users.lastSeen,
        }
      })
      .from(messages)
      .leftJoin(users, eq(messages.userId, users.id));

    let conditions = [eq(messages.isTyping, false)];

    if (chatType === "private" && userId) {
      conditions.push(eq(messages.chatType, "private"));
      conditions.push(eq(messages.privateChatUserId, userId));
    } else if (chatType === "design") {
      conditions.push(eq(messages.chatType, "design"));
    } else {
      conditions.push(eq(messages.chatType, "general"));
    }

    const result = await baseQuery
      .where(and(...conditions))
      .orderBy(messages.timestamp)
      .offset(startIndex)
      .limit(endIndex - startIndex + 1);

    return result.map(row => ({
      id: row.id,
      content: row.content,
      userId: row.userId,
      isAI: row.isAI,
      timestamp: row.timestamp,
      isTyping: row.isTyping,
      chatType: row.chatType,
      privateChatUserId: row.privateChatUserId,
      attachments: row.attachments,
      attachmentTypes: row.attachmentTypes,
      attachmentNames: row.attachmentNames,
      originalImageUrl: row.originalImageUrl,
      editPrompt: row.editPrompt,
      user: row.user?.id ? row.user as User : undefined
    }));
  }

  async getLastSummaryIndex(chatType: string, userId?: string): Promise<number> {
    const summaries = await this.getSummaries(chatType, userId, 1);
    return summaries.length > 0 ? summaries[0].endMessageIndex : 0;
  }

  // Task operations for PostgreSQL
  async createTask(insertTask: InsertTask): Promise<Task> {
    const result = await this.db.insert(tasks).values({
      ...insertTask,
      dueDate: insertTask.dueDate ? new Date(insertTask.dueDate) : null,
    }).returning();
    return result[0];
  }

  async getTasks(chatType?: string, userId?: string): Promise<TaskWithUsers[]> {
    let conditions: any[] = [];
    
    if (chatType) {
      conditions.push(eq(tasks.chatType, chatType));
    }
    
    if (userId) {
      conditions.push(
        sql`(${tasks.assignedTo} = ${userId} OR ${tasks.createdBy} = ${userId})`
      );
    }

    const result = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        status: tasks.status,
        priority: tasks.priority,
        assignedTo: tasks.assignedTo,
        createdBy: tasks.createdBy,
        dueDate: tasks.dueDate,
        createdAt: tasks.createdAt,
        updatedAt: tasks.updatedAt,
        relatedMessageId: tasks.relatedMessageId,
        chatType: tasks.chatType,
        assignedToUser: {
          id: sql`assigned_user.id`,
          username: sql`assigned_user.username`,
          displayName: sql`assigned_user.display_name`,
          role: sql`assigned_user.role`,
          avatar: sql`assigned_user.avatar`,
          isOnline: sql`assigned_user.is_online`,
          lastSeen: sql`assigned_user.last_seen`,
        },
        createdByUser: {
          id: sql`created_user.id`,
          username: sql`created_user.username`,
          displayName: sql`created_user.display_name`,
          role: sql`created_user.role`,
          avatar: sql`created_user.avatar`,
          isOnline: sql`created_user.is_online`,
          lastSeen: sql`created_user.last_seen`,
        }
      })
      .from(tasks)
      .leftJoin(sql`${users} as assigned_user`, eq(tasks.assignedTo, sql`assigned_user.id`))
      .leftJoin(sql`${users} as created_user`, eq(tasks.createdBy, sql`created_user.id`))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(tasks.createdAt));

    return result.map(row => ({
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      priority: row.priority,
      assignedTo: row.assignedTo,
      createdBy: row.createdBy,
      dueDate: row.dueDate,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      relatedMessageId: row.relatedMessageId,
      chatType: row.chatType,
      assignedToUser: row.assignedToUser.id ? row.assignedToUser as User : undefined,
      createdByUser: row.createdByUser.id ? row.createdByUser as User : undefined,
    }));
  }

  async getTask(id: string): Promise<TaskWithUsers | undefined> {
    const result = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        status: tasks.status,
        priority: tasks.priority,
        assignedTo: tasks.assignedTo,
        createdBy: tasks.createdBy,
        dueDate: tasks.dueDate,
        createdAt: tasks.createdAt,
        updatedAt: tasks.updatedAt,
        relatedMessageId: tasks.relatedMessageId,
        chatType: tasks.chatType,
        assignedToUser: {
          id: sql`assigned_user.id`,
          username: sql`assigned_user.username`,
          displayName: sql`assigned_user.display_name`,
          role: sql`assigned_user.role`,
          avatar: sql`assigned_user.avatar`,
          isOnline: sql`assigned_user.is_online`,
          lastSeen: sql`assigned_user.last_seen`,
        },
        createdByUser: {
          id: sql`created_user.id`,
          username: sql`created_user.username`,
          displayName: sql`created_user.display_name`,
          role: sql`created_user.role`,
          avatar: sql`created_user.avatar`,
          isOnline: sql`created_user.is_online`,
          lastSeen: sql`created_user.last_seen`,
        }
      })
      .from(tasks)
      .leftJoin(sql`${users} as assigned_user`, eq(tasks.assignedTo, sql`assigned_user.id`))
      .leftJoin(sql`${users} as created_user`, eq(tasks.createdBy, sql`created_user.id`))
      .where(eq(tasks.id, id))
      .limit(1);

    if (result.length === 0) return undefined;

    const row = result[0];
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      priority: row.priority,
      assignedTo: row.assignedTo,
      createdBy: row.createdBy,
      dueDate: row.dueDate,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      relatedMessageId: row.relatedMessageId,
      chatType: row.chatType,
      assignedToUser: row.assignedToUser.id ? row.assignedToUser as User : undefined,
      createdByUser: row.createdByUser.id ? row.createdByUser as User : undefined,
    };
  }

  async updateTask(id: string, updates: Partial<InsertTask>): Promise<Task> {
    const result = await this.db
      .update(tasks)
      .set({
        ...updates,
        updatedAt: new Date(),
        dueDate: updates.dueDate ? new Date(updates.dueDate) : undefined,
      })
      .where(eq(tasks.id, id))
      .returning();

    if (result.length === 0) throw new Error("Task not found");
    return result[0];
  }

  async deleteTask(id: string): Promise<void> {
    await this.db.delete(tasks).where(eq(tasks.id, id));
  }

  async getTasksByStatus(status: string, chatType?: string): Promise<TaskWithUsers[]> {
    let conditions = [eq(tasks.status, status)];
    
    if (chatType) {
      conditions.push(eq(tasks.chatType, chatType));
    }

    const result = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        status: tasks.status,
        priority: tasks.priority,
        assignedTo: tasks.assignedTo,
        createdBy: tasks.createdBy,
        dueDate: tasks.dueDate,
        createdAt: tasks.createdAt,
        updatedAt: tasks.updatedAt,
        relatedMessageId: tasks.relatedMessageId,
        chatType: tasks.chatType,
        assignedToUser: {
          id: sql`assigned_user.id`,
          username: sql`assigned_user.username`,
          displayName: sql`assigned_user.display_name`,
          role: sql`assigned_user.role`,
          avatar: sql`assigned_user.avatar`,
          isOnline: sql`assigned_user.is_online`,
          lastSeen: sql`assigned_user.last_seen`,
        },
        createdByUser: {
          id: sql`created_user.id`,
          username: sql`created_user.username`,
          displayName: sql`created_user.display_name`,
          role: sql`created_user.role`,
          avatar: sql`created_user.avatar`,
          isOnline: sql`created_user.is_online`,
          lastSeen: sql`created_user.last_seen`,
        }
      })
      .from(tasks)
      .leftJoin(sql`${users} as assigned_user`, eq(tasks.assignedTo, sql`assigned_user.id`))
      .leftJoin(sql`${users} as created_user`, eq(tasks.createdBy, sql`created_user.id`))
      .where(and(...conditions))
      .orderBy(desc(tasks.createdAt));

    return result.map(row => ({
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      priority: row.priority,
      assignedTo: row.assignedTo,
      createdBy: row.createdBy,
      dueDate: row.dueDate,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      relatedMessageId: row.relatedMessageId,
      chatType: row.chatType,
      assignedToUser: row.assignedToUser.id ? row.assignedToUser as User : undefined,
      createdByUser: row.createdByUser.id ? row.createdByUser as User : undefined,
    }));
  }

  async getTasksByAssignee(assigneeId: string, chatType?: string): Promise<TaskWithUsers[]> {
    let conditions = [eq(tasks.assignedTo, assigneeId)];
    
    if (chatType) {
      conditions.push(eq(tasks.chatType, chatType));
    }

    const result = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        status: tasks.status,
        priority: tasks.priority,
        assignedTo: tasks.assignedTo,
        createdBy: tasks.createdBy,
        dueDate: tasks.dueDate,
        createdAt: tasks.createdAt,
        updatedAt: tasks.updatedAt,
        relatedMessageId: tasks.relatedMessageId,
        chatType: tasks.chatType,
        assignedToUser: {
          id: sql`assigned_user.id`,
          username: sql`assigned_user.username`,
          displayName: sql`assigned_user.display_name`,
          role: sql`assigned_user.role`,
          avatar: sql`assigned_user.avatar`,
          isOnline: sql`assigned_user.is_online`,
          lastSeen: sql`assigned_user.last_seen`,
        },
        createdByUser: {
          id: sql`created_user.id`,
          username: sql`created_user.username`,
          displayName: sql`created_user.display_name`,
          role: sql`created_user.role`,
          avatar: sql`created_user.avatar`,
          isOnline: sql`created_user.is_online`,
          lastSeen: sql`created_user.last_seen`,
        }
      })
      .from(tasks)
      .leftJoin(sql`${users} as assigned_user`, eq(tasks.assignedTo, sql`assigned_user.id`))
      .leftJoin(sql`${users} as created_user`, eq(tasks.createdBy, sql`created_user.id`))
      .where(and(...conditions))
      .orderBy(desc(tasks.createdAt));

    return result.map(row => ({
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      priority: row.priority,
      assignedTo: row.assignedTo,
      createdBy: row.createdBy,
      dueDate: row.dueDate,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      relatedMessageId: row.relatedMessageId,
      chatType: row.chatType,
      assignedToUser: row.assignedToUser.id ? row.assignedToUser as User : undefined,
      createdByUser: row.createdByUser.id ? row.createdByUser as User : undefined,
    }));
  }

  async getDesignMode(userId: string): Promise<DesignMode | undefined> {
    const result = await this.db.select().from(designModes).where(eq(designModes.userId, userId)).limit(1);
    return result[0];
  }

  async setDesignMode(userId: string, mode: "concept" | "prints"): Promise<DesignMode> {
    const existing = await this.getDesignMode(userId);
    if (existing) {
      const updated = await this.db.update(designModes)
        .set({ mode, updatedAt: new Date() })
        .where(eq(designModes.userId, userId))
        .returning();
      return updated[0];
    } else {
      const result = await this.db.insert(designModes)
        .values({ userId, mode })
        .returning();
      return result[0];
    }
  }

  // Shared select projections for wholesale clients
  private static wholesaleClientSelect = {
    id: wholesaleClients.id,
    companyName: wholesaleClients.companyName,
    businessType: wholesaleClients.businessType,
    website: wholesaleClients.website,
    contactEmail: wholesaleClients.contactEmail,
    contactPhone: wholesaleClients.contactPhone,
    fullAddress: wholesaleClients.fullAddress,
    socialMedia: wholesaleClients.socialMedia,
    productCategories: wholesaleClients.productCategories,
    region: wholesaleClients.region,
    companySize: wholesaleClients.companySize,
    estimatedVolume: wholesaleClients.estimatedVolume,
    priceSegment: wholesaleClients.priceSegment,
    targetAudience: wholesaleClients.targetAudience,
    foundingYear: wholesaleClients.foundingYear,
    storeCount: wholesaleClients.storeCount,
    salesChannels: wholesaleClients.salesChannels,
    revenue: wholesaleClients.revenue,
    employeeCount: wholesaleClients.employeeCount,
    status: wholesaleClients.status,
    foundBy: wholesaleClients.foundBy,
    sourceUrl: wholesaleClients.sourceUrl,
    aiTags: wholesaleClients.aiTags,
    notes: wholesaleClients.notes,
    lastContact: wholesaleClients.lastContact,
    createdAt: wholesaleClients.createdAt,
    updatedAt: wholesaleClients.updatedAt,
    addedBy: wholesaleClients.addedBy,
    // VK integration fields
    vkUserId: wholesaleClients.vkUserId,
    vkConversationId: wholesaleClients.vkConversationId,
    vkProfileUrl: wholesaleClients.vkProfileUrl,
    isFromVk: wholesaleClients.isFromVk,
  };

  private static addedByUserSelect = {
    id: users.id,
    username: users.username,
    displayName: users.displayName,
    role: users.role,
    avatar: users.avatar,
    isOnline: users.isOnline,
    lastSeen: users.lastSeen,
  };

  // Wholesale client operations for PostgreSQL
  async createClient(insertClient: InsertWholesaleClient): Promise<WholesaleClient> {
    const result = await this.db.insert(wholesaleClients).values(insertClient).returning();
    return result[0];
  }

  async getClient(id: string): Promise<WholesaleClientWithUser | undefined> {
    const result = await this.db
      .select({
        ...PostgresStorage.wholesaleClientSelect,
        addedByUser: PostgresStorage.addedByUserSelect,
      })
      .from(wholesaleClients)
      .leftJoin(users, eq(wholesaleClients.addedBy, users.id))
      .where(eq(wholesaleClients.id, id))
      .limit(1);

    if (!result[0]) return undefined;

    const row = result[0];
    return {
      ...row,
      addedByUser: row.addedByUser?.id ? row.addedByUser as User : undefined,
    };
  }

  async getClients(
    limit: number = 100,
    filters?: {
      status?: string;
      region?: string;
      businessType?: string;
      search?: string;
    }
  ): Promise<WholesaleClientWithUser[]> {
    let conditions = [];

    if (filters) {
      if (filters.status) {
        conditions.push(eq(wholesaleClients.status, filters.status));
      }
      if (filters.region) {
        conditions.push(eq(wholesaleClients.region, filters.region));
      }
      if (filters.businessType) {
        conditions.push(eq(wholesaleClients.businessType, filters.businessType));
      }
      if (filters.search) {
        conditions.push(
          sql`(${wholesaleClients.companyName} ILIKE ${'%' + filters.search + '%'} OR 
               ${wholesaleClients.contactEmail} ILIKE ${'%' + filters.search + '%'} OR 
               ${wholesaleClients.website} ILIKE ${'%' + filters.search + '%'})`
        );
      }
    }

    const result = await this.db
      .select({
        ...PostgresStorage.wholesaleClientSelect,
        addedByUser: PostgresStorage.addedByUserSelect,
      })
      .from(wholesaleClients)
      .leftJoin(users, eq(wholesaleClients.addedBy, users.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(wholesaleClients.updatedAt))
      .limit(limit);

    return result.map(row => ({
      ...row,
      addedByUser: row.addedByUser?.id ? row.addedByUser as User : undefined,
    }));
  }

  async updateClient(id: string, updates: Partial<InsertWholesaleClient>): Promise<WholesaleClient> {
    const result = await this.db
      .update(wholesaleClients)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(wholesaleClients.id, id))
      .returning();
    return result[0];
  }

  async deleteClient(id: string): Promise<void> {
    // First, delete all related VK contacts to avoid foreign key constraint errors
    await this.db.delete(vkContacts).where(eq(vkContacts.wholesaleClientId, id));
    
    // Then delete the client
    await this.db.delete(wholesaleClients).where(eq(wholesaleClients.id, id));
  }

  async deleteAllClients(): Promise<void> {
    // First, delete all VK contacts that reference wholesale clients
    await this.db.delete(vkContacts);
    
    // Then delete all clients
    await this.db.delete(wholesaleClients);
  }

  async getClientsByTag(tag: string): Promise<WholesaleClientWithUser[]> {
    const result = await this.db
      .select({
        ...PostgresStorage.wholesaleClientSelect,
        addedByUser: PostgresStorage.addedByUserSelect,
      })
      .from(wholesaleClients)
      .leftJoin(users, eq(wholesaleClients.addedBy, users.id))
      .where(sql`${wholesaleClients.aiTags} @> ARRAY[${tag}]`)
      .orderBy(desc(wholesaleClients.updatedAt));

    return result.map(row => ({
      ...row,
      addedByUser: row.addedByUser?.id ? row.addedByUser as User : undefined,
    }));
  }

  async searchClientsByUrl(url: string): Promise<WholesaleClient | undefined> {
    const result = await this.db
      .select()
      .from(wholesaleClients)
      .where(sql`${wholesaleClients.sourceUrl} = ${url} OR ${wholesaleClients.website} = ${url}`)
      .limit(1);
    return result[0];
  }

  // VK Messages operations for PostgreSQL
  async createVkMessage(message: InsertVkMessage): Promise<VkMessage> {
    const result = await this.db.insert(vkMessages).values(message).returning();
    return result[0];
  }

  async getVkMessages(limit: number = 50, vkUserId?: number): Promise<VkMessageWithContact[]> {
    let conditions: any[] = [];
    
    if (vkUserId) {
      conditions.push(eq(vkMessages.vkUserId, vkUserId));
    }

    const result = await this.db
      .select({
        // VK Message fields
        id: vkMessages.id,
        vkMessageId: vkMessages.vkMessageId,
        vkUserId: vkMessages.vkUserId,
        text: vkMessages.text,
        date: vkMessages.date,
        isOutgoing: vkMessages.isOutgoing,
        attachments: vkMessages.attachments,
        conversationMessageId: vkMessages.conversationMessageId,
        isRead: vkMessages.isRead,
        isImportant: vkMessages.isImportant,
        leadScore: vkMessages.leadScore,
        extractedData: vkMessages.extractedData,
        aiAnalysis: vkMessages.aiAnalysis,
        createdAt: vkMessages.createdAt,
        syncedAt: vkMessages.syncedAt,
        // VK Contact fields
        contactId: vkContacts.id,
        contactFirstName: vkContacts.firstName,
        contactLastName: vkContacts.lastName,
        contactScreenName: vkContacts.screenName,
        contactPhoto: vkContacts.photo,
        contactCity: vkContacts.city,
        contactCountry: vkContacts.country,
        contactLastMessageDate: vkContacts.lastMessageDate,
        contactMessageCount: vkContacts.messageCount,
        contactLeadStatus: vkContacts.leadStatus,
        contactBusinessPotential: vkContacts.businessPotential,
        contactEstimatedOrderValue: vkContacts.estimatedOrderValue,
        contactTags: vkContacts.tags,
        contactNotes: vkContacts.notes,
        contactLastSyncAt: vkContacts.lastSyncAt,
        contactCreatedAt: vkContacts.createdAt,
        contactUpdatedAt: vkContacts.updatedAt,
        contactWholesaleClientId: vkContacts.wholesaleClientId,
      })
      .from(vkMessages)
      .leftJoin(vkContacts, eq(vkMessages.vkUserId, vkContacts.vkUserId))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(vkMessages.date))
      .limit(limit);

    return result.map(row => ({
      id: row.id,
      vkMessageId: row.vkMessageId,
      vkUserId: row.vkUserId,
      text: row.text,
      date: row.date,
      isOutgoing: row.isOutgoing,
      attachments: row.attachments,
      conversationMessageId: row.conversationMessageId,
      isRead: row.isRead,
      isImportant: row.isImportant,
      leadScore: row.leadScore,
      extractedData: row.extractedData,
      aiAnalysis: row.aiAnalysis,
      createdAt: row.createdAt,
      syncedAt: row.syncedAt,
      contact: row.contactId ? {
        id: row.contactId,
        vkUserId: row.vkUserId,
        firstName: row.contactFirstName,
        lastName: row.contactLastName,
        screenName: row.contactScreenName,
        photo: row.contactPhoto,
        city: row.contactCity,
        country: row.contactCountry,
        lastMessageDate: row.contactLastMessageDate,
        messageCount: row.contactMessageCount,
        leadStatus: row.contactLeadStatus,
        businessPotential: row.contactBusinessPotential,
        estimatedOrderValue: row.contactEstimatedOrderValue,
        tags: row.contactTags,
        notes: row.contactNotes,
        lastSyncAt: row.contactLastSyncAt,
        createdAt: row.contactCreatedAt,
        updatedAt: row.contactUpdatedAt,
        wholesaleClientId: row.contactWholesaleClientId,
      } : undefined
    }));
  }

  async getVkMessage(id: string): Promise<VkMessage | undefined> {
    const result = await this.db
      .select()
      .from(vkMessages)
      .where(eq(vkMessages.id, id))
      .limit(1);
    return result[0];
  }

  async updateVkMessage(id: string, updates: Partial<InsertVkMessage>): Promise<void> {
    await this.db
      .update(vkMessages)
      .set(updates)
      .where(eq(vkMessages.id, id));
  }

  async deleteVkMessage(id: string): Promise<void> {
    await this.db.delete(vkMessages).where(eq(vkMessages.id, id));
  }

  async deleteAllVkMessages(): Promise<void> {
    await this.db.delete(vkMessages);
  }

  async upsertVkMessage(message: InsertVkMessage): Promise<VkMessage> {
    const result = await this.db
      .insert(vkMessages)
      .values(message)
      .onConflictDoUpdate({
        target: vkMessages.vkMessageId,
        set: {
          text: message.text,
          date: message.date,
          isRead: message.isRead,
          isOutgoing: message.isOutgoing,
          isImportant: message.isImportant,
          leadScore: message.leadScore,
          extractedData: message.extractedData,
          aiAnalysis: message.aiAnalysis,
          attachments: message.attachments,
          conversationMessageId: message.conversationMessageId,
          syncedAt: new Date(),
        },
      })
      .returning();
    
    return result[0];
  }

  async getVkMessageByMessageId(vkMessageId: number): Promise<VkMessage | undefined> {
    const result = await this.db
      .select()
      .from(vkMessages)
      .where(eq(vkMessages.vkMessageId, vkMessageId))
      .limit(1);
    return result[0];
  }

  async getVkMessageCountByUserId(vkUserId: number): Promise<number> {
    const result = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(vkMessages)
      .where(eq(vkMessages.vkUserId, vkUserId));
    return result[0]?.count || 0;
  }

  async getVkMessagesByUserId(vkUserId: number): Promise<VkMessageWithContact[]> {
    const result = await this.db
      .select({
        // VK Message fields
        id: vkMessages.id,
        vkMessageId: vkMessages.vkMessageId,
        vkUserId: vkMessages.vkUserId,
        text: vkMessages.text,
        date: vkMessages.date,
        isOutgoing: vkMessages.isOutgoing,
        attachments: vkMessages.attachments,
        conversationMessageId: vkMessages.conversationMessageId,
        isRead: vkMessages.isRead,
        isImportant: vkMessages.isImportant,
        leadScore: vkMessages.leadScore,
        extractedData: vkMessages.extractedData,
        aiAnalysis: vkMessages.aiAnalysis,
        createdAt: vkMessages.createdAt,
        syncedAt: vkMessages.syncedAt,
        // VK Contact fields
        contactId: vkContacts.id,
        contactFirstName: vkContacts.firstName,
        contactLastName: vkContacts.lastName,
        contactScreenName: vkContacts.screenName,
        contactPhoto: vkContacts.photo,
        contactCity: vkContacts.city,
        contactCountry: vkContacts.country,
        contactLastMessageDate: vkContacts.lastMessageDate,
        contactMessageCount: vkContacts.messageCount,
        contactLeadStatus: vkContacts.leadStatus,
        contactBusinessPotential: vkContacts.businessPotential,
        contactEstimatedOrderValue: vkContacts.estimatedOrderValue,
        contactTags: vkContacts.tags,
        contactNotes: vkContacts.notes,
        contactLastSyncAt: vkContacts.lastSyncAt,
        contactCreatedAt: vkContacts.createdAt,
        contactUpdatedAt: vkContacts.updatedAt,
        contactWholesaleClientId: vkContacts.wholesaleClientId,
      })
      .from(vkMessages)
      .leftJoin(vkContacts, eq(vkMessages.vkUserId, vkContacts.vkUserId))
      .where(eq(vkMessages.vkUserId, vkUserId))
      .orderBy(desc(vkMessages.date));

    return result.map(row => ({
      id: row.id,
      vkMessageId: row.vkMessageId,
      vkUserId: row.vkUserId,
      text: row.text,
      date: row.date,
      isOutgoing: row.isOutgoing,
      attachments: row.attachments,
      conversationMessageId: row.conversationMessageId,
      isRead: row.isRead,
      isImportant: row.isImportant,
      leadScore: row.leadScore,
      extractedData: row.extractedData,
      aiAnalysis: row.aiAnalysis,
      createdAt: row.createdAt,
      syncedAt: row.syncedAt,
      contact: row.contactId ? {
        id: row.contactId,
        vkUserId: row.vkUserId,
        firstName: row.contactFirstName,
        lastName: row.contactLastName,
        screenName: row.contactScreenName,
        photo: row.contactPhoto,
        city: row.contactCity,
        country: row.contactCountry,
        lastMessageDate: row.contactLastMessageDate,
        messageCount: row.contactMessageCount,
        leadStatus: row.contactLeadStatus,
        businessPotential: row.contactBusinessPotential,
        estimatedOrderValue: row.contactEstimatedOrderValue,
        tags: row.contactTags,
        notes: row.contactNotes,
        lastSyncAt: row.contactLastSyncAt,
        createdAt: row.contactCreatedAt,
        updatedAt: row.contactUpdatedAt,
        wholesaleClientId: row.contactWholesaleClientId,
      } : undefined
    }));
  }

  async getUnreadVkMessages(): Promise<VkMessageWithContact[]> {
    const result = await this.db
      .select({
        message: vkMessages,
        contact: vkContacts
      })
      .from(vkMessages)
      .leftJoin(vkContacts, eq(vkMessages.vkUserId, vkContacts.vkUserId))
      .where(eq(vkMessages.isRead, false))
      .orderBy(desc(vkMessages.date));

    return result.map(row => ({
      id: row.message.id,
      vkMessageId: row.message.vkMessageId,
      vkUserId: row.message.vkUserId,
      text: row.message.text,
      date: row.message.date,
      isOutgoing: row.message.isOutgoing,
      attachments: row.message.attachments,
      conversationMessageId: row.message.conversationMessageId,
      isRead: row.message.isRead,
      isImportant: row.message.isImportant,
      leadScore: row.message.leadScore,
      extractedData: row.message.extractedData,
      aiAnalysis: row.message.aiAnalysis,
      syncedAt: row.message.syncedAt,
      createdAt: row.message.createdAt,
      contact: row.contact || undefined,
    })).filter(message => message.contact); // Only return messages with existing contacts
  }

  async getHotLeadMessages(): Promise<VkMessageWithContact[]> {
    const result = await this.db
      .select({
        message: vkMessages,
        contact: vkContacts
      })
      .from(vkMessages)
      .leftJoin(vkContacts, eq(vkMessages.vkUserId, vkContacts.vkUserId))
      .where(sql`${vkMessages.leadScore} >= 70`)
      .orderBy(desc(vkMessages.date));

    return result.map(row => ({
      id: row.message.id,
      vkMessageId: row.message.vkMessageId,
      vkUserId: row.message.vkUserId,
      text: row.message.text,
      date: row.message.date,
      isOutgoing: row.message.isOutgoing,
      attachments: row.message.attachments,
      conversationMessageId: row.message.conversationMessageId,
      isRead: row.message.isRead,
      isImportant: row.message.isImportant,
      leadScore: row.message.leadScore,
      extractedData: row.message.extractedData,
      aiAnalysis: row.message.aiAnalysis,
      syncedAt: row.message.syncedAt,
      createdAt: row.message.createdAt,
      contact: row.contact || undefined,
    })).filter(message => message.contact); // Only return messages with existing contacts
  }

  // VK Contacts operations for PostgreSQL
  async createVkContact(contact: InsertVkContact): Promise<VkContact> {
    const result = await this.db.insert(vkContacts).values(contact).returning();
    return result[0];
  }

  async getVkContacts(limit: number = 50): Promise<VkContactWithClient[]> {
    const result = await this.db
      .select()
      .from(vkContacts)
      .orderBy(desc(vkContacts.updatedAt))
      .limit(limit);

    return result.map(row => ({
      id: row.id,
      vkUserId: row.vkUserId,
      firstName: row.firstName,
      lastName: row.lastName,
      screenName: row.screenName,
      photo: row.photo,
      city: row.city,
      country: row.country,
      lastMessageDate: row.lastMessageDate,
      messageCount: row.messageCount,
      leadStatus: row.leadStatus,
      businessPotential: row.businessPotential,
      estimatedOrderValue: row.estimatedOrderValue,
      tags: row.tags,
      notes: row.notes,
      lastSyncAt: row.lastSyncAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      wholesaleClientId: row.wholesaleClientId,
      wholesaleClient: undefined, // Simplified for now - can be enhanced later
    }));
  }

  async getVkContact(vkUserId: number): Promise<VkContactWithClient | undefined> {
    const result = await this.db
      .select({
        // VK Contact fields
        id: vkContacts.id,
        vkUserId: vkContacts.vkUserId,
        firstName: vkContacts.firstName,
        lastName: vkContacts.lastName,
        screenName: vkContacts.screenName,
        photo: vkContacts.photo,
        city: vkContacts.city,
        country: vkContacts.country,
        lastMessageDate: vkContacts.lastMessageDate,
        messageCount: vkContacts.messageCount,
        leadStatus: vkContacts.leadStatus,
        businessPotential: vkContacts.businessPotential,
        estimatedOrderValue: vkContacts.estimatedOrderValue,
        tags: vkContacts.tags,
        notes: vkContacts.notes,
        lastSyncAt: vkContacts.lastSyncAt,
        createdAt: vkContacts.createdAt,
        updatedAt: vkContacts.updatedAt,
        wholesaleClientId: vkContacts.wholesaleClientId,
        // Wholesale Client fields (can be null)
        clientId: wholesaleClients.id,
        clientCompanyName: wholesaleClients.companyName,
        clientBusinessType: wholesaleClients.businessType,
        clientWebsite: wholesaleClients.website,
        clientContactEmail: wholesaleClients.contactEmail,
        clientContactPhone: wholesaleClients.contactPhone,
        clientSocialMedia: wholesaleClients.socialMedia,
        clientProductCategories: wholesaleClients.productCategories,
        clientRegion: wholesaleClients.region,
        clientCompanySize: wholesaleClients.companySize,
        clientEstimatedVolume: wholesaleClients.estimatedVolume,
        clientStatus: wholesaleClients.status,
        clientFoundBy: wholesaleClients.foundBy,
        clientSourceUrl: wholesaleClients.sourceUrl,
        clientAiTags: wholesaleClients.aiTags,
        clientNotes: wholesaleClients.notes,
        clientLastContact: wholesaleClients.lastContact,
        clientCreatedAt: wholesaleClients.createdAt,
        clientUpdatedAt: wholesaleClients.updatedAt,
        clientAddedBy: wholesaleClients.addedBy,
      })
      .from(vkContacts)
      .leftJoin(wholesaleClients, sql`${wholesaleClients.socialMedia} @> ARRAY[${vkContacts.vkUserId}::text]`)
      .where(eq(vkContacts.vkUserId, vkUserId))
      .limit(1);

    if (result.length === 0) return undefined;

    const row = result[0];
    return {
      id: row.id,
      vkUserId: row.vkUserId,
      firstName: row.firstName,
      lastName: row.lastName,
      screenName: row.screenName,
      photo: row.photo,
      city: row.city,
      country: row.country,
      lastMessageDate: row.lastMessageDate,
      messageCount: row.messageCount,
      leadStatus: row.leadStatus,
      businessPotential: row.businessPotential,
      estimatedOrderValue: row.estimatedOrderValue,
      tags: row.tags,
      notes: row.notes,
      lastSyncAt: row.lastSyncAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      wholesaleClientId: row.wholesaleClientId,
      wholesaleClient: row.clientId ? {
        id: row.clientId,
        companyName: row.clientCompanyName!,
        businessType: row.clientBusinessType!,
        website: row.clientWebsite,
        contactEmail: row.clientContactEmail,
        contactPhone: row.clientContactPhone,
        socialMedia: row.clientSocialMedia,
        productCategories: row.clientProductCategories,
        region: row.clientRegion,
        companySize: row.clientCompanySize,
        estimatedVolume: row.clientEstimatedVolume,
        status: row.clientStatus!,
        foundBy: row.clientFoundBy!,
        sourceUrl: row.clientSourceUrl,
        aiTags: row.clientAiTags,
        notes: row.clientNotes,
        lastContact: row.clientLastContact,
        createdAt: row.clientCreatedAt!,
        updatedAt: row.clientUpdatedAt!,
        addedBy: row.clientAddedBy!,
      } as WholesaleClient : undefined,
    };
  }

  async updateVkContact(vkUserId: number, updates: Partial<InsertVkContact>): Promise<void> {
    await this.db
      .update(vkContacts)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(vkContacts.vkUserId, vkUserId));
  }

  async deleteVkContact(vkUserId: number): Promise<void> {
    await this.db.delete(vkContacts).where(eq(vkContacts.vkUserId, vkUserId));
  }

  async getVkContactsByLeadStatus(status: string): Promise<VkContactWithClient[]> {
    const result = await this.db
      .select({
        // VK Contact fields
        id: vkContacts.id,
        vkUserId: vkContacts.vkUserId,
        firstName: vkContacts.firstName,
        lastName: vkContacts.lastName,
        screenName: vkContacts.screenName,
        photo: vkContacts.photo,
        city: vkContacts.city,
        country: vkContacts.country,
        lastMessageDate: vkContacts.lastMessageDate,
        messageCount: vkContacts.messageCount,
        leadStatus: vkContacts.leadStatus,
        businessPotential: vkContacts.businessPotential,
        estimatedOrderValue: vkContacts.estimatedOrderValue,
        tags: vkContacts.tags,
        notes: vkContacts.notes,
        lastSyncAt: vkContacts.lastSyncAt,
        createdAt: vkContacts.createdAt,
        updatedAt: vkContacts.updatedAt,
        wholesaleClientId: vkContacts.wholesaleClientId,
        // Wholesale Client fields (can be null)
        clientId: wholesaleClients.id,
        clientCompanyName: wholesaleClients.companyName,
        clientBusinessType: wholesaleClients.businessType,
        clientWebsite: wholesaleClients.website,
        clientContactEmail: wholesaleClients.contactEmail,
        clientContactPhone: wholesaleClients.contactPhone,
        clientSocialMedia: wholesaleClients.socialMedia,
        clientProductCategories: wholesaleClients.productCategories,
        clientRegion: wholesaleClients.region,
        clientCompanySize: wholesaleClients.companySize,
        clientEstimatedVolume: wholesaleClients.estimatedVolume,
        clientStatus: wholesaleClients.status,
        clientFoundBy: wholesaleClients.foundBy,
        clientSourceUrl: wholesaleClients.sourceUrl,
        clientAiTags: wholesaleClients.aiTags,
        clientNotes: wholesaleClients.notes,
        clientLastContact: wholesaleClients.lastContact,
        clientCreatedAt: wholesaleClients.createdAt,
        clientUpdatedAt: wholesaleClients.updatedAt,
        clientAddedBy: wholesaleClients.addedBy,
      })
      .from(vkContacts)
      .leftJoin(wholesaleClients, sql`${wholesaleClients.socialMedia} @> ARRAY[${vkContacts.vkUserId}::text]`)
      .where(eq(vkContacts.leadStatus, status))
      .orderBy(desc(vkContacts.updatedAt));

    return result.map(row => ({
      id: row.id,
      vkUserId: row.vkUserId,
      firstName: row.firstName,
      lastName: row.lastName,
      screenName: row.screenName,
      photo: row.photo,
      city: row.city,
      country: row.country,
      lastMessageDate: row.lastMessageDate,
      messageCount: row.messageCount,
      leadStatus: row.leadStatus,
      businessPotential: row.businessPotential,
      estimatedOrderValue: row.estimatedOrderValue,
      tags: row.tags,
      notes: row.notes,
      lastSyncAt: row.lastSyncAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      wholesaleClientId: row.wholesaleClientId,
      wholesaleClient: row.clientId ? {
        id: row.clientId,
        companyName: row.clientCompanyName!,
        businessType: row.clientBusinessType!,
        website: row.clientWebsite,
        contactEmail: row.clientContactEmail,
        contactPhone: row.clientContactPhone,
        socialMedia: row.clientSocialMedia,
        productCategories: row.clientProductCategories,
        region: row.clientRegion,
        companySize: row.clientCompanySize,
        estimatedVolume: row.clientEstimatedVolume,
        status: row.clientStatus!,
        foundBy: row.clientFoundBy!,
        sourceUrl: row.clientSourceUrl,
        aiTags: row.clientAiTags,
        notes: row.clientNotes,
        lastContact: row.clientLastContact,
        createdAt: row.clientCreatedAt!,
        updatedAt: row.clientUpdatedAt!,
        addedBy: row.clientAddedBy!,
      } as WholesaleClient : undefined,
    }));
  }

  async searchVkContactsByName(searchQuery: string): Promise<VkContactWithClient[]> {
    const query = `%${searchQuery.toLowerCase()}%`;
    
    const result = await this.db
      .select({
        // VK Contact fields
        id: vkContacts.id,
        vkUserId: vkContacts.vkUserId,
        firstName: vkContacts.firstName,
        lastName: vkContacts.lastName,
        screenName: vkContacts.screenName,
        photo: vkContacts.photo,
        city: vkContacts.city,
        country: vkContacts.country,
        lastMessageDate: vkContacts.lastMessageDate,
        messageCount: vkContacts.messageCount,
        leadStatus: vkContacts.leadStatus,
        businessPotential: vkContacts.businessPotential,
        estimatedOrderValue: vkContacts.estimatedOrderValue,
        tags: vkContacts.tags,
        notes: vkContacts.notes,
        lastSyncAt: vkContacts.lastSyncAt,
        createdAt: vkContacts.createdAt,
        updatedAt: vkContacts.updatedAt,
        wholesaleClientId: vkContacts.wholesaleClientId,
        // Wholesale Client fields (can be null)
        clientId: wholesaleClients.id,
        clientCompanyName: wholesaleClients.companyName,
        clientBusinessType: wholesaleClients.businessType,
        clientWebsite: wholesaleClients.website,
        clientContactEmail: wholesaleClients.contactEmail,
        clientContactPhone: wholesaleClients.contactPhone,
        clientSocialMedia: wholesaleClients.socialMedia,
        clientProductCategories: wholesaleClients.productCategories,
        clientRegion: wholesaleClients.region,
        clientCompanySize: wholesaleClients.companySize,
        clientEstimatedVolume: wholesaleClients.estimatedVolume,
        clientStatus: wholesaleClients.status,
        clientFoundBy: wholesaleClients.foundBy,
        clientSourceUrl: wholesaleClients.sourceUrl,
        clientAiTags: wholesaleClients.aiTags,
        clientNotes: wholesaleClients.notes,
        clientLastContact: wholesaleClients.lastContact,
        clientCreatedAt: wholesaleClients.createdAt,
        clientUpdatedAt: wholesaleClients.updatedAt,
        clientAddedBy: wholesaleClients.addedBy,
      })
      .from(vkContacts)
      .leftJoin(wholesaleClients, sql`${wholesaleClients.socialMedia} @> ARRAY[${vkContacts.vkUserId}::text]`)
      .where(
        sql`(LOWER(${vkContacts.firstName}) LIKE ${query} OR 
             LOWER(${vkContacts.lastName}) LIKE ${query} OR 
             LOWER(${vkContacts.screenName}) LIKE ${query} OR 
             LOWER(CONCAT(${vkContacts.firstName}, ' ', ${vkContacts.lastName})) LIKE ${query})`
      )
      .orderBy(desc(vkContacts.updatedAt));

    return result.map(row => ({
      id: row.id,
      vkUserId: row.vkUserId,
      firstName: row.firstName,
      lastName: row.lastName,
      screenName: row.screenName,
      photo: row.photo,
      city: row.city,
      country: row.country,
      lastMessageDate: row.lastMessageDate,
      messageCount: row.messageCount,
      leadStatus: row.leadStatus,
      businessPotential: row.businessPotential,
      estimatedOrderValue: row.estimatedOrderValue,
      tags: row.tags,
      notes: row.notes,
      lastSyncAt: row.lastSyncAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      wholesaleClientId: row.wholesaleClientId,
      wholesaleClient: row.clientId ? {
        id: row.clientId,
        companyName: row.clientCompanyName!,
        businessType: row.clientBusinessType!,
        website: row.clientWebsite,
        contactEmail: row.clientContactEmail,
        contactPhone: row.clientContactPhone,
        socialMedia: row.clientSocialMedia,
        productCategories: row.clientProductCategories,
        region: row.clientRegion,
        companySize: row.clientCompanySize,
        estimatedVolume: row.clientEstimatedVolume,
        status: row.clientStatus!,
        foundBy: row.clientFoundBy!,
        sourceUrl: row.clientSourceUrl,
        aiTags: row.clientAiTags,
        notes: row.clientNotes,
        lastContact: row.clientLastContact,
        createdAt: row.clientCreatedAt!,
        updatedAt: row.clientUpdatedAt!,
        addedBy: row.clientAddedBy!,
      } as WholesaleClient : undefined,
    }));
  }

  async upsertVkContact(contact: InsertVkContact): Promise<VkContact> {
    const result = await this.db
      .insert(vkContacts)
      .values(contact)
      .onConflictDoUpdate({
        target: vkContacts.vkUserId,
        set: {
          firstName: contact.firstName,
          lastName: contact.lastName,
          screenName: contact.screenName,
          photo: contact.photo,
          city: contact.city,
          country: contact.country,
          lastMessageDate: contact.lastMessageDate,
          messageCount: contact.messageCount,
          leadStatus: contact.leadStatus,
          businessPotential: contact.businessPotential,
          estimatedOrderValue: contact.estimatedOrderValue,
          tags: contact.tags,
          notes: contact.notes,
          lastSyncAt: new Date(),
          wholesaleClientId: contact.wholesaleClientId,
          updatedAt: new Date(),
        },
      })
      .returning();
    
    return result[0];
  }

  // VK Integration Settings operations for PostgreSQL
  async createVkIntegrationSettings(settings: InsertVkIntegrationSettings): Promise<VkIntegrationSettings> {
    const result = await this.db.insert(vkIntegrationSettings).values(settings).returning();
    return result[0];
  }

  async getVkIntegrationSettings(userId: string): Promise<VkIntegrationSettings | undefined> {
    const result = await this.db
      .select()
      .from(vkIntegrationSettings)
      .where(eq(vkIntegrationSettings.userId, userId))
      .limit(1);
    return result[0];
  }

  async updateVkIntegrationSettings(userId: string, updates: Partial<InsertVkIntegrationSettings>): Promise<void> {
    await this.db
      .update(vkIntegrationSettings)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(vkIntegrationSettings.userId, userId));
  }

  async deleteVkIntegrationSettings(userId: string): Promise<void> {
    await this.db.delete(vkIntegrationSettings).where(eq(vkIntegrationSettings.userId, userId));
  }

  // VK Message Templates operations for PostgreSQL
  async createVkMessageTemplate(template: InsertVkMessageTemplate): Promise<VkMessageTemplate> {
    const result = await this.db.insert(vkMessageTemplates).values(template).returning();
    return result[0];
  }

  async getVkMessageTemplates(userId: string): Promise<VkMessageTemplate[]> {
    const result = await this.db
      .select()
      .from(vkMessageTemplates)
      .where(and(eq(vkMessageTemplates.userId, userId), eq(vkMessageTemplates.isActive, true)))
      .orderBy(vkMessageTemplates.sortOrder);
    return result;
  }

  async getVkMessageTemplate(id: string): Promise<VkMessageTemplate | undefined> {
    const result = await this.db
      .select()
      .from(vkMessageTemplates)
      .where(eq(vkMessageTemplates.id, id))
      .limit(1);
    return result[0];
  }

  async updateVkMessageTemplate(id: string, updates: Partial<InsertVkMessageTemplate>): Promise<void> {
    await this.db
      .update(vkMessageTemplates)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(vkMessageTemplates.id, id));
  }

  async deleteVkMessageTemplate(id: string): Promise<void> {
    await this.db.delete(vkMessageTemplates).where(eq(vkMessageTemplates.id, id));
  }

  async incrementTemplateUsage(id: string): Promise<void> {
    await this.db
      .update(vkMessageTemplates)
      .set({ 
        usageCount: sql`${vkMessageTemplates.usageCount} + 1`,
        updatedAt: new Date() 
      })
      .where(eq(vkMessageTemplates.id, id));
  }

  // Brand Knowledge operations for PostgreSQL
  async createBrandKnowledge(knowledge: InsertBrandKnowledge): Promise<BrandKnowledge> {
    const result = await this.db.insert(brandKnowledge).values(knowledge).returning();
    return result[0];
  }

  async getBrandKnowledge(id: string): Promise<BrandKnowledge | undefined> {
    const result = await this.db
      .select()
      .from(brandKnowledge)
      .where(eq(brandKnowledge.id, id))
      .limit(1);
    return result[0];
  }

  async getBrandKnowledgeByCategory(category: string, subCategory?: string): Promise<BrandKnowledge[]> {
    let conditions = [eq(brandKnowledge.category, category), eq(brandKnowledge.isActive, true)];
    if (subCategory) {
      conditions.push(eq(brandKnowledge.subCategory, subCategory));
    }
    
    const result = await this.db
      .select()
      .from(brandKnowledge)
      .where(and(...conditions))
      .orderBy(brandKnowledge.createdAt);
    return result;
  }

  async getAllBrandKnowledge(limit = 100): Promise<BrandKnowledge[]> {
    const result = await this.db
      .select()
      .from(brandKnowledge)
      .where(eq(brandKnowledge.isActive, true))
      .orderBy(brandKnowledge.updatedAt)
      .limit(limit);
    return result;
  }

  async searchBrandKnowledge(query: string): Promise<BrandKnowledge[]> {
    const searchTerm = `%${query.toLowerCase()}%`;
    const result = await this.db
      .select()
      .from(brandKnowledge)
      .where(and(
        eq(brandKnowledge.isActive, true),
        or(
          sql`LOWER(${brandKnowledge.title}) LIKE ${searchTerm}`,
          sql`LOWER(${brandKnowledge.content}) LIKE ${searchTerm}`
        )
      ))
      .orderBy(brandKnowledge.confidence)
      .limit(50);
    return result;
  }

  async updateBrandKnowledge(id: string, updates: Partial<InsertBrandKnowledge>): Promise<void> {
    await this.db
      .update(brandKnowledge)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(brandKnowledge.id, id));
  }

  async deleteBrandKnowledge(id: string): Promise<void> {
    await this.db.delete(brandKnowledge).where(eq(brandKnowledge.id, id));
  }

  // Brand Products operations for PostgreSQL
  async createBrandProduct(product: InsertBrandProduct): Promise<BrandProduct> {
    const result = await this.db.insert(brandProducts).values(product).returning();
    return result[0];
  }

  async getBrandProduct(id: string): Promise<BrandProduct | undefined> {
    const result = await this.db
      .select()
      .from(brandProducts)
      .where(eq(brandProducts.id, id))
      .limit(1);
    return result[0];
  }

  async getBrandProducts(limit = 100): Promise<BrandProductWithPrices[]> {
    const result = await this.db
      .select({
        id: brandProducts.id,
        name: brandProducts.name,
        description: brandProducts.description,
        categoryId: brandProducts.categoryId,
        subCategoryId: brandProducts.subCategoryId,
        materials: brandProducts.materials,
        colors: brandProducts.colors,
        sizes: brandProducts.sizes,
        features: brandProducts.features,
        targetAudience: brandProducts.targetAudience,
        season: brandProducts.season,
        collection: brandProducts.collection,
        images: brandProducts.images,
        isActive: brandProducts.isActive,
        createdAt: brandProducts.createdAt,
        updatedAt: brandProducts.updatedAt
      })
      .from(brandProducts)
      .where(eq(brandProducts.isActive, true))
      .orderBy(brandProducts.name)
      .limit(limit);

    // Get prices for each product
    const products: BrandProductWithPrices[] = [];
    for (const product of result) {
      const prices = await this.getBrandPricesByProduct(product.id);
      products.push({ ...product, prices });
    }
    return products;
  }

  async getBrandProductsByCategory(category: string): Promise<BrandProductWithPrices[]> {
    const result = await this.db
      .select()
      .from(brandProducts)
      .where(and(eq(brandProducts.categoryId, category), eq(brandProducts.isActive, true)))
      .orderBy(brandProducts.name);

    const products: BrandProductWithPrices[] = [];
    for (const product of result) {
      const prices = await this.getBrandPricesByProduct(product.id);
      products.push({ ...product, prices });
    }
    return products;
  }

  async searchBrandProducts(query: string): Promise<BrandProductWithPrices[]> {
    const searchTerm = `%${query.toLowerCase()}%`;
    const result = await this.db
      .select()
      .from(brandProducts)
      .where(and(
        eq(brandProducts.isActive, true),
        or(
          sql`LOWER(${brandProducts.name}) LIKE ${searchTerm}`,
          sql`LOWER(${brandProducts.description}) LIKE ${searchTerm}`
        )
      ))
      .orderBy(brandProducts.name)
      .limit(50);

    const products: BrandProductWithPrices[] = [];
    for (const product of result) {
      const prices = await this.getBrandPricesByProduct(product.id);
      products.push({ ...product, prices });
    }
    return products;
  }

  async updateBrandProduct(id: string, updates: Partial<InsertBrandProduct>): Promise<void> {
    await this.db
      .update(brandProducts)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(brandProducts.id, id));
  }

  async deleteBrandProduct(id: string): Promise<void> {
    await this.db.delete(brandProducts).where(eq(brandProducts.id, id));
  }

  // Brand Prices operations for PostgreSQL
  async createBrandPrice(price: InsertBrandPrice): Promise<BrandPrice> {
    const result = await this.db.insert(brandPrices).values(price).returning();
    return result[0];
  }

  async getBrandPrice(id: string): Promise<BrandPrice | undefined> {
    const result = await this.db
      .select()
      .from(brandPrices)
      .where(eq(brandPrices.id, id))
      .limit(1);
    return result[0];
  }

  async getBrandPrices(limit = 100): Promise<BrandPriceWithProduct[]> {
    const result = await this.db
      .select({
        id: brandPrices.id,
        productId: brandPrices.productId,
        productName: brandPrices.productName,
        priceType: brandPrices.priceType,
        price: brandPrices.price,
        currency: brandPrices.currency,
        minQuantity: brandPrices.minQuantity,
        maxQuantity: brandPrices.maxQuantity,
        discountPercent: brandPrices.discountPercent,
        specialConditions: brandPrices.specialConditions,
        isActive: brandPrices.isActive,
        validFrom: brandPrices.validFrom,
        validUntil: brandPrices.validUntil,
        createdAt: brandPrices.createdAt,
        updatedAt: brandPrices.updatedAt,
        product: {
          id: brandProducts.id,
          name: brandProducts.name,
          description: brandProducts.description,
          categoryId: brandProducts.categoryId,
          subCategoryId: brandProducts.subCategoryId,
          materials: brandProducts.materials,
          colors: brandProducts.colors,
          sizes: brandProducts.sizes,
          features: brandProducts.features,
          targetAudience: brandProducts.targetAudience,
          season: brandProducts.season,
          collection: brandProducts.collection,
          images: brandProducts.images,
          isActive: brandProducts.isActive,
          createdAt: brandProducts.createdAt,
          updatedAt: brandProducts.updatedAt
        }
      })
      .from(brandPrices)
      .leftJoin(brandProducts, eq(brandPrices.productId, brandProducts.id))
      .where(eq(brandPrices.isActive, true))
      .orderBy(brandPrices.priceType, brandPrices.price)
      .limit(limit);

    return result.map(row => ({
      id: row.id,
      productId: row.productId,
      productName: row.productName,
      priceType: row.priceType,
      price: row.price,
      currency: row.currency,
      minQuantity: row.minQuantity,
      maxQuantity: row.maxQuantity,
      discountPercent: row.discountPercent,
      specialConditions: row.specialConditions,
      isActive: row.isActive,
      validFrom: row.validFrom,
      validUntil: row.validUntil,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      product: row.product?.id ? row.product as BrandProduct : undefined
    }));
  }

  async getBrandPricesByType(priceType: string): Promise<BrandPriceWithProduct[]> {
    const result = await this.db
      .select({
        id: brandPrices.id,
        productId: brandPrices.productId,
        productName: brandPrices.productName,
        priceType: brandPrices.priceType,
        price: brandPrices.price,
        currency: brandPrices.currency,
        minQuantity: brandPrices.minQuantity,
        maxQuantity: brandPrices.maxQuantity,
        discountPercent: brandPrices.discountPercent,
        specialConditions: brandPrices.specialConditions,
        isActive: brandPrices.isActive,
        validFrom: brandPrices.validFrom,
        validUntil: brandPrices.validUntil,
        createdAt: brandPrices.createdAt,
        updatedAt: brandPrices.updatedAt,
        product: {
          id: brandProducts.id,
          name: brandProducts.name,
          description: brandProducts.description,
          categoryId: brandProducts.categoryId,
          subCategoryId: brandProducts.subCategoryId,
          materials: brandProducts.materials,
          colors: brandProducts.colors,
          sizes: brandProducts.sizes,
          features: brandProducts.features,
          targetAudience: brandProducts.targetAudience,
          season: brandProducts.season,
          collection: brandProducts.collection,
          images: brandProducts.images,
          isActive: brandProducts.isActive,
          createdAt: brandProducts.createdAt,
          updatedAt: brandProducts.updatedAt
        }
      })
      .from(brandPrices)
      .leftJoin(brandProducts, eq(brandPrices.productId, brandProducts.id))
      .where(and(eq(brandPrices.priceType, priceType), eq(brandPrices.isActive, true)))
      .orderBy(brandPrices.price);

    return result.map(row => ({
      id: row.id,
      productId: row.productId,
      productName: row.productName,
      priceType: row.priceType,
      price: row.price,
      currency: row.currency,
      minQuantity: row.minQuantity,
      maxQuantity: row.maxQuantity,
      discountPercent: row.discountPercent,
      specialConditions: row.specialConditions,
      isActive: row.isActive,
      validFrom: row.validFrom,
      validUntil: row.validUntil,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      product: row.product?.id ? row.product as BrandProduct : undefined
    }));
  }

  async getBrandPricesByProduct(productId: string): Promise<BrandPrice[]> {
    const result = await this.db
      .select()
      .from(brandPrices)
      .where(and(eq(brandPrices.productId, productId), eq(brandPrices.isActive, true)))
      .orderBy(brandPrices.priceType, brandPrices.minQuantity);
    return result;
  }

  async updateBrandPrice(id: string, updates: Partial<InsertBrandPrice>): Promise<void> {
    await this.db
      .update(brandPrices)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(brandPrices.id, id));
  }

  async deleteBrandPrice(id: string): Promise<void> {
    await this.db.delete(brandPrices).where(eq(brandPrices.id, id));
  }

  // Brand Categories operations for PostgreSQL
  async createBrandCategory(category: InsertBrandCategory): Promise<BrandCategory> {
    const result = await this.db.insert(brandCategories).values(category).returning();
    return result[0];
  }

  async getBrandCategory(id: string): Promise<BrandCategory | undefined> {
    const result = await this.db
      .select()
      .from(brandCategories)
      .where(eq(brandCategories.id, id))
      .limit(1);
    return result[0];
  }

  async getBrandCategories(): Promise<BrandCategoryWithChildren[]> {
    const result = await this.db
      .select()
      .from(brandCategories)
      .where(eq(brandCategories.isActive, true))
      .orderBy(brandCategories.level, brandCategories.sortOrder);

    // Build hierarchy
    const categoryMap = new Map<string, BrandCategoryWithChildren>();
    const rootCategories: BrandCategoryWithChildren[] = [];

    // First pass: create all categories
    for (const cat of result) {
      const categoryWithChildren: BrandCategoryWithChildren = {
        ...cat,
        children: [],
        parent: undefined
      };
      categoryMap.set(cat.id, categoryWithChildren);
    }

    // Second pass: build hierarchy
    for (const cat of result) {
      const categoryWithChildren = categoryMap.get(cat.id)!;
      if (cat.parentCategoryId) {
        const parent = categoryMap.get(cat.parentCategoryId);
        if (parent) {
          categoryWithChildren.parent = parent;
          parent.children!.push(categoryWithChildren);
        }
      } else {
        rootCategories.push(categoryWithChildren);
      }
    }

    return rootCategories;
  }

  async getBrandCategoriesByLevel(level: number): Promise<BrandCategory[]> {
    const result = await this.db
      .select()
      .from(brandCategories)
      .where(and(eq(brandCategories.level, level), eq(brandCategories.isActive, true)))
      .orderBy(brandCategories.sortOrder);
    return result;
  }

  async updateBrandCategory(id: string, updates: Partial<InsertBrandCategory>): Promise<void> {
    await this.db
      .update(brandCategories)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(brandCategories.id, id));
  }

  async deleteBrandCategory(id: string): Promise<void> {
    await this.db.delete(brandCategories).where(eq(brandCategories.id, id));
  }

  // Brand Analysis History operations for PostgreSQL
  async createBrandAnalysisHistory(analysis: InsertBrandAnalysisHistory): Promise<BrandAnalysisHistory> {
    const result = await this.db.insert(brandAnalysisHistory).values(analysis).returning();
    return result[0];
  }

  async getBrandAnalysisHistory(id: string): Promise<BrandAnalysisHistory | undefined> {
    const result = await this.db
      .select()
      .from(brandAnalysisHistory)
      .where(eq(brandAnalysisHistory.id, id))
      .limit(1);
    return result[0];
  }

  async getBrandAnalysisHistoryByType(analysisType: string, limit = 10): Promise<BrandAnalysisHistory[]> {
    const result = await this.db
      .select()
      .from(brandAnalysisHistory)
      .where(eq(brandAnalysisHistory.analysisType, analysisType))
      .orderBy(desc(brandAnalysisHistory.startedAt))
      .limit(limit);
    return result;
  }

  async getLatestBrandAnalysis(analysisType?: string): Promise<BrandAnalysisHistory | undefined> {
    const conditions = analysisType ? [eq(brandAnalysisHistory.analysisType, analysisType)] : [];
    
    const result = await this.db
      .select()
      .from(brandAnalysisHistory)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(brandAnalysisHistory.startedAt))
      .limit(1);
    
    return result[0];
  }

  async updateBrandAnalysisHistory(id: string, updates: Partial<InsertBrandAnalysisHistory>): Promise<void> {
    await this.db
      .update(brandAnalysisHistory)
      .set(updates)
      .where(eq(brandAnalysisHistory.id, id));
  }

  async deleteBrandAnalysisHistory(id: string): Promise<void> {
    await this.db.delete(brandAnalysisHistory).where(eq(brandAnalysisHistory.id, id));
  }

  // Wholesale Credentials operations (with encryption)
  async createWholesiteCredentials(credentials: InsertWholesiteCredentials): Promise<WholesiteCredentials> {
    const id = randomUUID();
    
    // Encrypt password before saving
    const encryptedPasswordValue = credentials.password 
      ? encryptPassword(credentials.password)
      : null;
    
    const credentialsToSave = {
      ...credentials,
      id,
      password: encryptedPasswordValue || '',
      createdAt: new Date(),
      updatedAt: new Date()
    };
    
    const result = await this.db.insert(wholesiteCredentials).values([credentialsToSave]).returning();
    return result[0];
  }

  async getWholesiteCredentials(id: string): Promise<WholesiteCredentials | undefined> {
    const result = await this.db.select().from(wholesiteCredentials).where(eq(wholesiteCredentials.id, id)).limit(1);
    return result[0];
  }

  async getWholesiteCredentialsByUser(userId: string): Promise<WholesiteCredentials[]> {
    return await this.db.select().from(wholesiteCredentials).where(eq(wholesiteCredentials.userId, userId));
  }

  async getWholesiteCredentialsByWebsite(userId: string, websiteUrl: string): Promise<WholesiteCredentials | undefined> {
    const result = await this.db.select().from(wholesiteCredentials)
      .where(and(eq(wholesiteCredentials.userId, userId), eq(wholesiteCredentials.websiteUrl, websiteUrl)))
      .limit(1);
    return result[0];
  }

  async updateWholesiteCredentials(id: string, updates: Partial<InsertWholesiteCredentials>): Promise<WholesiteCredentials | null> {
    // Encrypt password if it's being updated
    const updatesToSave = { ...updates, updatedAt: new Date() };
    
    if (updates.password) {
      updatesToSave.password = encryptPassword(updates.password);
    }
    
    const result = await this.db
      .update(wholesiteCredentials)
      .set(updatesToSave)
      .where(eq(wholesiteCredentials.id, id))
      .returning();
    
    return result[0] || null;
  }

  async deleteWholesiteCredentials(id: string): Promise<void> {
    await this.db.delete(wholesiteCredentials).where(eq(wholesiteCredentials.id, id));
  }

  // Wholesale Sync History operations
  async createWholesiteSyncHistory(sync: InsertWholesiteSyncHistory): Promise<WholesiteSyncHistory> {
    const syncData = {
      ...sync,
      errors: Array.isArray(sync.errors) ? sync.errors.join(' | ') : sync.errors
    };
    const result = await this.db.insert(wholesiteSyncHistory).values([syncData]).returning();
    return result[0];
  }

  async getWholesiteSyncHistory(id: string): Promise<WholesiteSyncHistory | undefined> {
    const result = await this.db.select().from(wholesiteSyncHistory).where(eq(wholesiteSyncHistory.id, id)).limit(1);
    return result[0];
  }

  async getWholesiteSyncHistoryByCredentials(credentialsId: string, limit = 10): Promise<WholesiteSyncHistory[]> {
    return await this.db.select().from(wholesiteSyncHistory)
      .where(eq(wholesiteSyncHistory.credentialsId, credentialsId))
      .orderBy(desc(wholesiteSyncHistory.createdAt))
      .limit(limit);
  }

  async getLatestWholesiteSync(credentialsId: string): Promise<WholesiteSyncHistory | undefined> {
    const result = await this.db.select().from(wholesiteSyncHistory)
      .where(eq(wholesiteSyncHistory.credentialsId, credentialsId))
      .orderBy(desc(wholesiteSyncHistory.createdAt))
      .limit(1);
    return result[0];
  }

  async updateWholesiteSyncHistory(id: string, updates: Partial<InsertWholesiteSyncHistory>): Promise<WholesiteSyncHistory | null> {
    // Convert errors array to string if needed
    const updateData: any = { ...updates };
    if (updateData.errors && Array.isArray(updateData.errors)) {
      updateData.errors = updateData.errors.join(' | ');
    }
    
    const result = await this.db.update(wholesiteSyncHistory)
      .set(updateData)
      .where(eq(wholesiteSyncHistory.id, id))
      .returning();
    return result[0] || null;
  }

  async deleteWholesiteSyncHistory(id: string): Promise<void> {
    await this.db.delete(wholesiteSyncHistory).where(eq(wholesiteSyncHistory.id, id));
  }

  // Wholesale Products operations
  async createWholesiteProduct(product: InsertWholesiteProduct): Promise<WholesiteProduct> {
    const result = await this.db.insert(wholesiteProducts).values(product).returning();
    return result[0];
  }

  async getWholesiteProduct(id: string): Promise<WholesiteProduct | undefined> {
    const result = await this.db.select().from(wholesiteProducts).where(eq(wholesiteProducts.id, id)).limit(1);
    return result[0];
  }

  async getWholesiteProductsByCredentials(credentialsId: string, limit = 100): Promise<WholesiteProduct[]> {
    return await this.db.select().from(wholesiteProducts)
      .where(eq(wholesiteProducts.credentialsId, credentialsId))
      .limit(limit);
  }

  async getWholesiteProductBySku(credentialsId: string, wholesiteSku: string): Promise<WholesiteProduct | undefined> {
    const result = await this.db.select().from(wholesiteProducts)
      .where(and(
        eq(wholesiteProducts.credentialsId, credentialsId),
        eq(wholesiteProducts.wholesiteSku, wholesiteSku)
      ))
      .limit(1);
    return result[0];
  }

  async searchWholesiteProducts(credentialsId: string, query: string): Promise<WholesiteProduct[]> {
    return await this.db.select().from(wholesiteProducts)
      .where(and(
        eq(wholesiteProducts.credentialsId, credentialsId),
        or(
          sql`${wholesiteProducts.wholesiteName} ILIKE ${`%${query}%`}`,
          sql`${wholesiteProducts.wholesiteSku} ILIKE ${`%${query}%`}`
        )
      ));
  }

  async updateWholesiteProduct(id: string, updates: Partial<InsertWholesiteProduct>): Promise<WholesiteProduct | null> {
    const result = await this.db.update(wholesiteProducts)
      .set(updates)
      .where(eq(wholesiteProducts.id, id))
      .returning();
    return result[0] || null;
  }

  async deleteWholesiteProduct(id: string): Promise<void> {
    await this.db.delete(wholesiteProducts).where(eq(wholesiteProducts.id, id));
  }

  async deleteWholesiteProductsByCredentials(credentialsId: string): Promise<void> {
    await this.db.delete(wholesiteProducts).where(eq(wholesiteProducts.credentialsId, credentialsId));
  }

  // Wholesale Session operations
  async createWholesaleSession(insertSession: InsertWholesaleSession): Promise<WholesaleSession> {
    // Remove existing active session for this user first
    await this.expireWholesaleSession(insertSession.userId);
    
    const sessionWithDefaults = {
      ...insertSession,
      expiresAt: insertSession.expiresAt || new Date(Date.now() + 30 * 60 * 1000), // 30 minutes default
    };
    
    const result = await this.db.insert(wholesaleSessions).values(sessionWithDefaults).returning();
    return result[0];
  }

  async getActiveWholesaleSession(userId: string): Promise<WholesaleSession | undefined> {
    const result = await this.db
      .select()
      .from(wholesaleSessions)
      .where(and(
        eq(wholesaleSessions.userId, userId),
        eq(wholesaleSessions.isActive, true),
        sql`${wholesaleSessions.expiresAt} > NOW()`
      ))
      .limit(1);
    
    return result[0];
  }

  async updateWholesaleSession(userId: string, updates: Partial<InsertWholesaleSession>): Promise<WholesaleSession | null> {
    const updateData = {
      ...updates,
      lastActivityTime: new Date(),
      updatedAt: new Date(),
    };
    
    const result = await this.db
      .update(wholesaleSessions)
      .set(updateData)
      .where(and(
        eq(wholesaleSessions.userId, userId),
        eq(wholesaleSessions.isActive, true)
      ))
      .returning();
    
    return result[0] || null;
  }

  async expireWholesaleSession(userId: string): Promise<void> {
    await this.db
      .update(wholesaleSessions)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(wholesaleSessions.userId, userId));
  }

  async cleanExpiredWholesaleSessions(): Promise<void> {
    await this.db
      .update(wholesaleSessions)
      .set({ isActive: false, updatedAt: new Date() })
      .where(and(
        eq(wholesaleSessions.isActive, true),
        sql`${wholesaleSessions.expiresAt} <= NOW()`
      ));
  }
}

// Use PostgreSQL storage in production or if DATABASE_URL is available
export const storage = process.env.DATABASE_URL 
  ? new PostgresStorage() 
  : new MemStorage();
