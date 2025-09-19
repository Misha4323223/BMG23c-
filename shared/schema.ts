import { sql } from "drizzle-orm";
import { pgTable, text, varchar, timestamp, boolean, integer, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = pgTable("chat_users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(), // Хешированный пароль
  displayName: text("display_name").notNull(),
  role: text("role").notNull(),
  avatar: text("avatar"),
  isOnline: boolean("is_online").default(false),
  lastSeen: timestamp("last_seen"),
  // Профессиональная информация
  workPhone: text("work_phone"), // Рабочий телефон
  workEmail: text("work_email"), // Рабочая почта
  department: text("department"), // Отдел (например, "Оптовый отдел", "Арт-цех")
  position: text("position"), // Должность (например, "Оптовый менеджер")
  responsibilities: text("responsibilities").array(), // Зоны ответственности
  workingHours: text("working_hours"), // Рабочие часы
  personalNotes: text("personal_notes"), // Личные заметки о сотруднике для AI
  // User personalization fields
  favoriteStyles: text("favorite_styles").array(),
  communicationStyle: text("communication_style").default("standard"), // formal, casual, standard
  totalInteractions: integer("total_interactions").default(0),
  // Поля для аутентификации
  isActive: boolean("is_active").default(true), // Активен ли аккаунт
  lastLogin: timestamp("last_login"), // Последний вход
  createdAt: timestamp("created_at").defaultNow(),
});

export const messages = pgTable("chat_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  content: text("content").notNull(),
  userId: varchar("user_id").references(() => users.id),
  isAI: boolean("is_ai").default(false),
  timestamp: timestamp("timestamp").defaultNow(),
  isTyping: boolean("is_typing").default(false),
  chatType: text("chat_type").default("general"), // "general", "private", "design", or "wholesale"
  privateChatUserId: varchar("private_chat_user_id").references(() => users.id), // For private AI chats
  attachments: text("attachments").array(), // Array of file URLs/paths
  attachmentTypes: text("attachment_types").array(), // Array of file types (image, video, audio, document)
  attachmentNames: text("attachment_names").array(), // Array of original file names
  originalImageUrl: text("original_image_url"), // URL of original image if this is an edited version
  editPrompt: text("edit_prompt"), // The editing prompt used to create this version
});

export const conversationSummaries = pgTable("conversation_summaries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  chatType: text("chat_type").notNull(), // "general", "private", or "design"
  userId: varchar("user_id").references(() => users.id), // For private chats
  startMessageIndex: integer("start_message_index").notNull(), // Starting message number
  endMessageIndex: integer("end_message_index").notNull(), // Ending message number
  summary: text("summary").notNull(), // AI-generated summary
  messageCount: integer("message_count").notNull(), // Number of messages in this summary
  createdAt: timestamp("created_at").defaultNow(),
});

export const designModes = pgTable("design_modes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id).notNull(),
  mode: text("mode").notNull().default("concept"), // "concept", "prints"
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const tasks = pgTable("tasks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  description: text("description"),
  status: text("status").notNull().default("pending"), // pending, in_progress, on_review, completed, cancelled
  priority: text("priority").default("medium"), // low, medium, high, urgent
  assignedTo: varchar("assigned_to").references(() => users.id),
  createdBy: varchar("created_by").references(() => users.id).notNull(),
  dueDate: timestamp("due_date"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  relatedMessageId: varchar("related_message_id").references(() => messages.id), // Link to original message if created from chat
  chatType: text("chat_type").default("general"), // Which chat the task belongs to: "general", "private", or "design"
});

export const wholesaleClients = pgTable("wholesale_clients", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  companyName: text("company_name").notNull(),
  businessType: text("business_type"), // retail, production, distribution, brand
  website: text("website"),
  contactEmail: text("contact_email"),
  contactPhone: text("contact_phone"),
  fullAddress: text("full_address"), // Точный адрес (не только регион)
  socialMedia: text("social_media").array(), // Array of social media links
  productCategories: text("product_categories").array(), // Array of product categories
  region: text("region"),
  companySize: text("company_size"), // small, medium, large
  estimatedVolume: text("estimated_volume"), // estimated order volumes
  priceSegment: text("price_segment"), // economy, medium, premium, luxury
  targetAudience: text("target_audience"), // детский/подростковый/взрослый, мужской/женский/унисекс
  foundingYear: integer("founding_year"), // Год основания
  storeCount: integer("store_count"), // Количество торговых точек
  salesChannels: text("sales_channels").array(), // online-only, offline-only, omnichannel
  revenue: text("revenue"), // Приблизительная выручка/оборот
  employeeCount: text("employee_count"), // Количество сотрудников
  status: text("status").default("Потенциальные"), // Потенциальные, Действующие
  foundBy: text("found_by").default("AI"), // AI, manual
  sourceUrl: text("source_url"), // URL where info was extracted from
  aiTags: text("ai_tags").array(), // AI-generated tags for categorization
  notes: text("notes"), // Manual notes from managers
  lastContact: timestamp("last_contact"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  addedBy: varchar("added_by").references(() => users.id), // User who added this client
  // VK integration fields
  vkUserId: integer("vk_user_id"), // VK user ID if this client is from VK
  vkConversationId: integer("vk_conversation_id"), // VK conversation ID
  vkProfileUrl: text("vk_profile_url"), // VK profile URL
  isFromVk: boolean("is_from_vk").default(false), // Flag to identify VK contacts
});

// VK Messages table for storing VK conversations
export const vkMessages = pgTable("vk_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  vkMessageId: integer("vk_message_id").notNull().unique(), // Original VK message ID
  vkUserId: integer("vk_user_id").notNull(), // VK user ID who sent the message
  text: text("text"), // Message text content
  date: timestamp("date").notNull(), // Message timestamp
  isOutgoing: boolean("is_outgoing").default(false), // True if sent by us, false if received
  attachments: text("attachments").array(), // VK attachments (photos, docs, etc.)
  conversationMessageId: integer("conversation_message_id"), // VK conversation message ID
  isRead: boolean("is_read").default(false), // Whether message has been read by us
  isImportant: boolean("is_important").default(false), // AI-flagged as important
  leadScore: integer("lead_score"), // AI-calculated lead score (1-10)
  extractedData: text("extracted_data"), // JSON with extracted business data
  aiAnalysis: text("ai_analysis"), // AI analysis of the message
  syncedAt: timestamp("synced_at").defaultNow(), // When message was synced from VK
  createdAt: timestamp("created_at").defaultNow(),
});

// VK Contacts table for managing VK contacts
export const vkContacts = pgTable("vk_contacts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  vkUserId: integer("vk_user_id").notNull().unique(), // VK user ID
  firstName: text("first_name"), // VK first name
  lastName: text("last_name"), // VK last name
  screenName: text("screen_name"), // VK domain/screen name
  photo: text("photo"), // Profile photo URL
  city: text("city"), // User's city
  country: text("country"), // User's country
  lastMessageDate: timestamp("last_message_date"), // Last message from this contact
  messageCount: integer("message_count").default(0), // Total messages from this contact
  leadStatus: text("lead_status").default("unknown"), // unknown, cold, warm, hot, converted
  businessPotential: text("business_potential"), // low, medium, high based on AI analysis
  estimatedOrderValue: integer("estimated_order_value"), // Estimated potential order value
  tags: text("tags").array(), // AI and manual tags
  notes: text("notes"), // Manual notes about this contact
  lastSyncAt: timestamp("last_sync_at").defaultNow(), // Last sync with VK
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  // Link to wholesale client if converted
  wholesaleClientId: varchar("wholesale_client_id").references(() => wholesaleClients.id),
});

// VK Integration Settings
export const vkIntegrationSettings = pgTable("vk_integration_settings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id).notNull(), // User who owns this integration
  accessToken: text("access_token"), // VK access token (encrypted)
  isActive: boolean("is_active").default(false), // Whether integration is active
  lastSyncAt: timestamp("last_sync_at"), // Last successful sync
  syncInterval: integer("sync_interval").default(300), // Sync interval in seconds (default 5 min)
  autoReplyEnabled: boolean("auto_reply_enabled").default(false), // Auto-reply feature
  autoReplyTemplate: text("auto_reply_template"), // Template for auto-replies
  notificationsEnabled: boolean("notifications_enabled").default(true), // Enable notifications
  leadScoringEnabled: boolean("lead_scoring_enabled").default(true), // Enable AI lead scoring
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// VK Message Templates for quick sending
export const vkMessageTemplates = pgTable("vk_message_templates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id).notNull(), // User who owns this template
  name: text("name").notNull(), // Template name for display (e.g., "Приветствие", "Каталог")
  content: text("content").notNull(), // Template message content
  category: text("category").default("general"), // general, greeting, catalog, follow-up, closing
  isActive: boolean("is_active").default(true), // Whether template is active
  usageCount: integer("usage_count").default(0), // How many times template was used
  tags: text("tags").array(), // Tags for categorization
  sortOrder: integer("sort_order").default(0), // Order for display
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Таблица для сессий пользователей
export const userSessions = pgTable("user_sessions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id).notNull(),
  sessionToken: text("session_token").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

// Таблицы для системы знаний о бренде
export const brandKnowledge = pgTable("brand_knowledge", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(), // Название знания/темы
  content: text("content").notNull(), // Основной контент
  category: text("category").notNull(), // products, prices, company, marketing, etc.
  subCategory: text("sub_category"), // Подкатегория для детализации
  source: text("source"), // Источник информации (url, manual, vk, etc.)
  sourceType: text("source_type").default("auto"), // auto, manual, vk_api, web_search
  lastVerified: timestamp("last_verified"), // Последняя проверка актуальности
  isActive: boolean("is_active").default(true), // Активно ли знание
  confidence: integer("confidence").default(90), // Уверенность в информации (0-100)
  tags: text("tags").array(), // Теги для поиска и категоризации
  relatedUrls: text("related_urls").array(), // Связанные URL
  updatedBy: varchar("updated_by").references(() => users.id), // Кто последний обновлял
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const brandProducts = pgTable("brand_products", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(), // Название товара
  description: text("description"), // Описание товара
  categoryId: varchar("category_id").references(() => brandCategories.id), // FK на категорию
  subCategoryId: varchar("sub_category_id").references(() => brandCategories.id), // FK на подкатегорию
  materials: text("materials").array(), // Материалы
  colors: text("colors").array(), // Доступные цвета
  sizes: text("sizes").array(), // Доступные размеры
  features: text("features").array(), // Особенности товара
  targetAudience: text("target_audience"), // Целевая аудитория
  season: text("season"), // Сезонность
  collection: text("collection"), // Коллекция
  images: text("images").array(), // Ссылки на изображения
  isActive: boolean("is_active").default(true), // Активен ли товар
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const brandPrices = pgTable("brand_prices", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  productId: varchar("product_id").references(() => brandProducts.id), // Связь с товаром
  productName: text("product_name"), // Название товара (если нет продукта в brandProducts)
  priceType: text("price_type").notNull(), // retail, wholesale, production, special
  price: integer("price").notNull(), // Цена в копейках
  currency: text("currency").default("RUB"), // Валюта
  minQuantity: integer("min_quantity").default(1), // Минимальное количество
  maxQuantity: integer("max_quantity"), // Максимальное количество (если есть ограничения)
  discountPercent: integer("discount_percent"), // Процент скидки
  specialConditions: text("special_conditions"), // Особые условия
  isActive: boolean("is_active").default(true), // Актуальна ли цена
  validFrom: timestamp("valid_from").defaultNow(), // Действует с
  validUntil: timestamp("valid_until"), // Действует до
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const brandCategories = pgTable("brand_categories", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull().unique(), // Название категории
  description: text("description"), // Описание категории
  parentCategoryId: varchar("parent_category_id"), // Родительская категория (логическая связь)
  level: integer("level").default(1), // Уровень вложенности
  sortOrder: integer("sort_order").default(0), // Порядок сортировки
  isActive: boolean("is_active").default(true), // Активна ли категория
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const brandAnalysisHistory = pgTable("brand_analysis_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  analysisType: text("analysis_type").notNull(), // full_brand_scan, product_analysis, price_check, competitor_analysis
  trigger: text("trigger").notNull(), // manual, scheduled, ai_request
  status: text("status").default("running"), // running, completed, failed
  searchQuery: text("search_query"), // Поисковый запрос, если применимо
  sourcesAnalyzed: text("sources_analyzed").array(), // Проанализированные источники
  newDataFound: boolean("new_data_found").default(false), // Найдены ли новые данные
  dataChanges: text("data_changes"), // JSON с изменениями
  summary: text("summary"), // Краткое резюме анализа
  detailedResults: text("detailed_results"), // Подробные результаты
  inputParams: text("input_params"), // JSON с входными параметрами
  resultPayload: text("result_payload"), // JSON с результатами
  errorDetails: text("error_details"), // Детали ошибки если status = failed
  durationMs: integer("duration_ms"), // Длительность в миллисекундах
  triggeredBy: varchar("triggered_by").references(() => users.id), // Кто запустил анализ
  startedAt: timestamp("started_at").defaultNow(),
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  lastSeen: true,
  totalInteractions: true, // Auto-managed
  lastLogin: true,
  createdAt: true,
}).extend({
  favoriteStyles: z.array(z.string()).optional(),
  communicationStyle: z.enum(["formal", "casual", "standard"]).optional(),
  responsibilities: z.array(z.string()).optional(),
  password: z.string().min(6, "Пароль должен быть не менее 6 символов"),
  workEmail: z.string().email("Некорректный email").optional(),
});

export const insertMessageSchema = createInsertSchema(messages).omit({
  id: true,
  timestamp: true,
}).extend({
  attachments: z.array(z.string()).optional(),
  attachmentTypes: z.array(z.string()).optional(),
  attachmentNames: z.array(z.string()).optional(),
  originalImageUrl: z.string().optional(),
  editPrompt: z.string().optional(),
});

export const insertSummarySchema = createInsertSchema(conversationSummaries).omit({
  id: true,
  createdAt: true,
});

export const insertDesignModeSchema = createInsertSchema(designModes).omit({
  id: true,
  updatedAt: true,
}).extend({
  mode: z.enum(["concept", "prints"]),
});

export const insertTaskSchema = createInsertSchema(tasks).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  status: z.enum(["pending", "in_progress", "on_review", "completed", "cancelled"]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  dueDate: z.string().datetime().optional(),
});

export const insertWholesaleClientSchema = createInsertSchema(wholesaleClients).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  businessType: z.enum(["retail", "production", "distribution", "brand"]).optional(),
  companySize: z.enum(["small", "medium", "large"]).optional(),
  priceSegment: z.enum(["economy", "medium", "premium", "luxury"]).optional(),
  status: z.enum(["Потенциальные", "Действующие"]).optional(),
  foundBy: z.enum(["AI", "manual"]).optional(),
  socialMedia: z.array(z.string()).optional(),
  productCategories: z.array(z.string()).optional(),
  salesChannels: z.array(z.string()).optional(),
  aiTags: z.array(z.string()).optional(),
});

export const insertVkMessageSchema = createInsertSchema(vkMessages).omit({
  id: true,
  syncedAt: true,
  createdAt: true,
}).extend({
  attachments: z.array(z.string()).optional(),
});

export const insertVkContactSchema = createInsertSchema(vkContacts).omit({
  id: true,
  lastSyncAt: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  leadStatus: z.enum(["unknown", "cold", "warm", "hot", "converted"]).optional(),
  businessPotential: z.enum(["low", "medium", "high"]).optional(),
  tags: z.array(z.string()).optional(),
});

export const insertVkIntegrationSettingsSchema = createInsertSchema(vkIntegrationSettings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertVkMessageTemplateSchema = createInsertSchema(vkMessageTemplates).omit({
  id: true,
  usageCount: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  category: z.enum(["general", "greeting", "catalog", "follow-up", "closing"]).optional(),
  tags: z.array(z.string()).optional(),
});

export const insertUserSessionSchema = createInsertSchema(userSessions).omit({
  id: true,
  createdAt: true,
});

export const insertBrandKnowledgeSchema = createInsertSchema(brandKnowledge).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  category: z.enum(["products", "prices", "company", "marketing", "services", "policies"]),
  sourceType: z.enum(["auto", "manual", "vk_api", "web_search"]).optional(),
  confidence: z.number().min(0).max(100).optional(),
  tags: z.array(z.string()).optional(),
  relatedUrls: z.array(z.string()).optional(),
});

export const insertBrandProductSchema = createInsertSchema(brandProducts).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  materials: z.array(z.string()).optional(),
  colors: z.array(z.string()).optional(),
  sizes: z.array(z.string()).optional(),
  features: z.array(z.string()).optional(),
  images: z.array(z.string()).optional(),
  categoryId: z.string().optional(),
  subCategoryId: z.string().optional(),
});

export const insertBrandPriceSchema = createInsertSchema(brandPrices).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  priceType: z.enum(["retail", "wholesale", "production", "special"]),
  currency: z.enum(["RUB", "USD", "EUR"]).optional(),
  price: z.number().min(0),
  minQuantity: z.number().min(1).optional(),
  maxQuantity: z.number().min(1).optional(),
  discountPercent: z.number().min(0).max(100).optional(),
});

export const insertBrandCategorySchema = createInsertSchema(brandCategories).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  level: z.number().min(1).optional(),
  sortOrder: z.number().min(0).optional(),
});

export const insertBrandAnalysisHistorySchema = createInsertSchema(brandAnalysisHistory).omit({
  id: true,
  startedAt: true,
  createdAt: true,
}).extend({
  analysisType: z.enum(["full_brand_scan", "product_analysis", "price_check", "competitor_analysis"]),
  trigger: z.enum(["manual", "scheduled", "ai_request"]),
  status: z.enum(["running", "completed", "failed"]).optional(),
  sourcesAnalyzed: z.array(z.string()).optional(),
  executionTime: z.number().min(0).optional(),
});

// Таблица для хранения учетных данных оптового сайта
export const wholesiteCredentials = pgTable("wholesite_credentials", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id).notNull(), // Пользователь, который добавил учетные данные
  username: text("username").notNull(), // Логин для оптового сайта
  password: text("password").notNull(), // Зашифрованный пароль (AES-256-GCM)
  websiteUrl: text("website_url").notNull().default("https://opt.booomerangs.ru"), // URL оптового сайта
  isActive: boolean("is_active").default(true), // Активны ли учетные данные
  lastLoginAttempt: timestamp("last_login_attempt"), // Последняя попытка входа
  lastSuccessfulLogin: timestamp("last_successful_login"), // Последний успешный вход
  loginStatus: text("login_status").default("pending"), // pending, success, failed, expired
  errorMessage: text("error_message"), // Сообщение об ошибке при неудачном входе
  sessionCookies: text("session_cookies"), // Зашифрованные куки сессии (AES-256-GCM)
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  // Уникальное ограничение: один пользователь - один сайт
  uniqueUserWebsite: uniqueIndex("unique_user_website").on(table.userId, table.websiteUrl),
}));

// Таблица для истории синхронизации с оптовым сайтом
export const wholesiteSyncHistory = pgTable("wholesite_sync_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialsId: varchar("credentials_id").references(() => wholesiteCredentials.id).notNull(),
  syncType: text("sync_type").notNull(), // full_sync, products_only, prices_only, incremental
  status: text("status").default("running"), // running, completed, failed, partial
  startedAt: timestamp("started_at").defaultNow(),
  completedAt: timestamp("completed_at"),
  productsFound: integer("products_found").default(0), // Количество найденных товаров
  pricesUpdated: integer("prices_updated").default(0), // Количество обновленных цен
  newProducts: integer("new_products").default(0), // Количество новых товаров
  errors: text("errors"), // Ошибки в виде текста (JSON.stringify или разделенные |)
  summary: text("summary"), // Краткое описание результатов синхронизации
  detailedLog: text("detailed_log"), // Подробный лог операций
  triggeredBy: varchar("triggered_by").references(() => users.id), // Кто запустил синхронизацию
  duration: integer("duration").default(0), // Длительность в секундах
  createdAt: timestamp("created_at").defaultNow(),
});

// Таблица для товаров с оптового сайта (расширение branchProducts для оптовых данных)
export const wholesiteProducts = pgTable("wholesite_products", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialsId: varchar("credentials_id").references(() => wholesiteCredentials.id).notNull(), // Связь с учетными данными
  brandProductId: varchar("brand_product_id").references(() => brandProducts.id), // Связь с основным товаром
  wholesiteSku: text("wholesite_sku"), // Артикул в оптовом сайте
  wholesiteName: text("wholesite_name").notNull(), // Название товара на оптовом сайте
  wholesiteDescription: text("wholesite_description"), // Описание с оптового сайта
  wholesiteCategory: text("wholesite_category"), // Категория на оптовом сайте
  wholesiteUrl: text("wholesite_url"), // Прямая ссылка на товар
  currentPrice: integer("current_price"), // Текущая оптовая цена в копейках
  retailPrice: integer("retail_price"), // Розничная цена в копейках
  stockStatus: text("stock_status").default("unknown"), // in_stock, out_of_stock, limited, unknown
  stockQuantity: integer("stock_quantity"), // Количество на складе (если доступно)
  minOrderQuantity: integer("min_order_quantity").default(1), // Минимальный заказ
  maxOrderQuantity: integer("max_order_quantity"), // Максимальный заказ
  images: text("images").array(), // Изображения товара с оптового сайта
  specifications: text("specifications"), // JSON с характеристиками товара
  lastSyncAt: timestamp("last_sync_at").defaultNow(), // Последняя синхронизация
  isActive: boolean("is_active").default(true), // Активен ли товар на оптовом сайте
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  // Уникальные ограничения для предотвращения дубликатов
  uniqueCredentialsSku: uniqueIndex("unique_credentials_sku").on(table.credentialsId, table.wholesiteSku).where(sql`${table.wholesiteSku} IS NOT NULL`),
  uniqueWholesiteUrl: uniqueIndex("unique_wholesite_url").on(table.wholesiteUrl).where(sql`${table.wholesiteUrl} IS NOT NULL`),
}));

// Zod схемы для новых таблиц оптового сайта
export const insertWholesiteCredentialsSchema = createInsertSchema(wholesiteCredentials).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  loginStatus: z.enum(["pending", "success", "failed", "expired"]).optional(),
  websiteUrl: z.string().url().optional(),
});

export const insertWholesiteSyncHistorySchema = createInsertSchema(wholesiteSyncHistory).omit({
  id: true,
  startedAt: true,
  createdAt: true,
}).extend({
  syncType: z.enum(["full_sync", "products_only", "prices_only", "incremental"]),
  status: z.enum(["running", "completed", "failed", "partial"]).optional(),
  errors: z.array(z.string()).optional(),
});

export const insertWholesiteProductSchema = createInsertSchema(wholesiteProducts).omit({
  id: true,
  lastSyncAt: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  stockStatus: z.enum(["in_stock", "out_of_stock", "limited", "unknown"]).optional(),
  images: z.array(z.string()).optional(),
  currentPrice: z.number().min(0).optional(),
  retailPrice: z.number().min(0).optional(),
  minOrderQuantity: z.number().min(1).optional(),
  maxOrderQuantity: z.number().min(1).optional(),
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;
export type InsertMessage = z.infer<typeof insertMessageSchema>;
export type Message = typeof messages.$inferSelect;
export type InsertSummary = z.infer<typeof insertSummarySchema>;
export type ConversationSummary = typeof conversationSummaries.$inferSelect;
export type InsertDesignMode = z.infer<typeof insertDesignModeSchema>;
export type DesignMode = typeof designModes.$inferSelect;
export type InsertTask = z.infer<typeof insertTaskSchema>;
export type Task = typeof tasks.$inferSelect;
export type InsertWholesaleClient = z.infer<typeof insertWholesaleClientSchema>;
export type WholesaleClient = typeof wholesaleClients.$inferSelect;
export type InsertVkMessage = z.infer<typeof insertVkMessageSchema>;
export type VkMessage = typeof vkMessages.$inferSelect;
export type InsertVkContact = z.infer<typeof insertVkContactSchema>;
export type VkContact = typeof vkContacts.$inferSelect;
export type InsertVkIntegrationSettings = z.infer<typeof insertVkIntegrationSettingsSchema>;
export type VkIntegrationSettings = typeof vkIntegrationSettings.$inferSelect;
export type InsertVkMessageTemplate = z.infer<typeof insertVkMessageTemplateSchema>;
export type VkMessageTemplate = typeof vkMessageTemplates.$inferSelect;
export type InsertUserSession = z.infer<typeof insertUserSessionSchema>;
export type UserSession = typeof userSessions.$inferSelect;

export type MessageWithUser = Message & {
  user?: User;
};

export type TaskWithUsers = Task & {
  assignedToUser?: User;
  createdByUser?: User;
};

export type WholesaleClientWithUser = WholesaleClient & {
  addedByUser?: User;
};

export type VkContactWithClient = VkContact & {
  wholesaleClient?: WholesaleClient;
};

export type VkMessageWithContact = VkMessage & {
  contact?: VkContact;
};

export type InsertBrandKnowledge = z.infer<typeof insertBrandKnowledgeSchema>;
export type BrandKnowledge = typeof brandKnowledge.$inferSelect;
export type InsertBrandProduct = z.infer<typeof insertBrandProductSchema>;
export type BrandProduct = typeof brandProducts.$inferSelect;
export type InsertBrandPrice = z.infer<typeof insertBrandPriceSchema>;
export type BrandPrice = typeof brandPrices.$inferSelect;
export type InsertBrandCategory = z.infer<typeof insertBrandCategorySchema>;
export type BrandCategory = typeof brandCategories.$inferSelect;
export type InsertBrandAnalysisHistory = z.infer<typeof insertBrandAnalysisHistorySchema>;
export type BrandAnalysisHistory = typeof brandAnalysisHistory.$inferSelect;

// Типы для оптового сайта
export type InsertWholesiteCredentials = z.infer<typeof insertWholesiteCredentialsSchema>;
export type WholesiteCredentials = typeof wholesiteCredentials.$inferSelect;
export type InsertWholesiteSyncHistory = z.infer<typeof insertWholesiteSyncHistorySchema>;
export type WholesiteSyncHistory = typeof wholesiteSyncHistory.$inferSelect;
export type InsertWholesiteProduct = z.infer<typeof insertWholesiteProductSchema>;
export type WholesiteProduct = typeof wholesiteProducts.$inferSelect;

export type BrandPriceWithProduct = BrandPrice & {
  product?: BrandProduct;
};

export type BrandProductWithPrices = BrandProduct & {
  prices?: BrandPrice[];
};

export type BrandCategoryWithChildren = BrandCategory & {
  children?: BrandCategory[];
  parent?: BrandCategory;
};

// Schema for parsing contact data from КП (Commercial Proposals)
export const parsedContactInfoSchema = z.object({
  companyName: z.string().optional(),
  vkLinks: z.array(z.string().url()).optional(), // VK group/profile URLs
  phones: z.array(z.string()).optional(), // Phone numbers
  emails: z.array(z.string().email()).optional(), // Email addresses  
  addresses: z.array(z.string()).optional(), // Physical addresses
  websites: z.array(z.string().url()).optional(), // Website URLs
  extractedFromText: z.string().optional(), // Original КП text excerpt
  confidence: z.number().min(0).max(1).default(0), // Parsing confidence score
});

export type ParsedContactInfo = z.infer<typeof parsedContactInfoSchema>;

// Таблица для сессионной памяти wholesale товаров
export const wholesaleSessions = pgTable("wholesale_sessions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id).notNull(), // Пользователь, которому принадлежит сессия
  lastSearchQuery: text("last_search_query"), // Последний поисковый запрос
  foundProducts: text("found_products"), // JSON с найденными товарами
  currentFocusProduct: text("current_focus_product"), // JSON с текущим товаром в фокусе
  sessionStartTime: timestamp("session_start_time").defaultNow(), // Начало сессии
  lastActivityTime: timestamp("last_activity_time").defaultNow(), // Последняя активность
  expiresAt: timestamp("expires_at").notNull(), // Когда истекает сессия (обычно через 30 минут)
  isActive: boolean("is_active").default(true), // Активна ли сессия
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertWholesaleSessionSchema = createInsertSchema(wholesaleSessions).omit({
  id: true,
  sessionStartTime: true,
  lastActivityTime: true,
  createdAt: true,
  updatedAt: true,
});

// Типы для работы с wholesale сессиями
export type WholesaleSession = typeof wholesaleSessions.$inferSelect;
export type InsertWholesaleSession = z.infer<typeof insertWholesaleSessionSchema>;
