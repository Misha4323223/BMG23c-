/**
 * WooCommerceAPIService - Работа с WooCommerce REST API
 * Заменяет парсинг сайта на прямые API вызовы
 */

export interface WooCommerceCredentials {
  id: string;
  consumerKey: string;
  consumerSecret: string;
  websiteUrl: string;
}

export interface WooCommerceVariation {
  id: number;
  sku: string;
  price: string;
  regular_price: string;
  sale_price: string;
  stock_status: 'instock' | 'outofstock' | 'onbackorder';
  stock_quantity: number | null;
  attributes: Array<{
    name: string;
    option: string;
  }>;
}

export interface WooCommerceProduct {
  id: number;
  name: string;
  description: string;
  short_description: string;
  sku: string;
  price: string;
  regular_price: string;
  sale_price: string;
  stock_status: 'instock' | 'outofstock' | 'onbackorder';
  stock_quantity: number | null;
  categories: Array<{
    id: number;
    name: string;
    slug: string;
  }>;
  images: Array<{
    id: number;
    src: string;
    alt: string;
  }>;
  attributes: Array<{
    id: number;
    name: string;
    options: string[];
  }>;
  permalink: string;
  date_created: string;
  date_modified: string;
  status: 'publish' | 'draft' | 'private';
  // Новые поля для поддержки вариантов
  variations?: number[]; // ID вариантов товара
  type: 'simple' | 'variable' | 'grouped' | 'external';
}

// Импортируем интерфейсы из существующего сервиса для совместимости
export interface WholesiteProduct {
  id: string;
  wholesiteSku: string;
  name: string;
  description?: string;
  price: number;
  discountPrice?: number;
  currency: string;
  category: string;
  subcategory?: string;
  availability: boolean;
  stockQuantity?: number;
  images: string[];
  specifications: Record<string, any>;
  wholesiteUrl: string;
  lastUpdated: Date;
}

export interface SyncResult {
  success: boolean;
  productsFound: number;
  pricesUpdated: number;
  newProducts: number;
  errors: string[];
  summary: string;
  duration: number;
  products: WholesiteProduct[];
}

export class WooCommerceAPIService {
  private consumerKey: string;
  private consumerSecret: string;
  private baseUrl: string;
  private apiUrl: string;

  constructor() {
    this.consumerKey = process.env.WOOCOMMERCE_CONSUMER_KEY || '';
    this.consumerSecret = process.env.WOOCOMMERCE_CONSUMER_SECRET || '';
    
    if (!this.consumerKey || !this.consumerSecret) {
      throw new Error('WooCommerce API ключи не найдены в переменных окружения');
    }

    // Базовый URL сайта opt.booomerangs.ru
    this.baseUrl = 'https://opt.booomerangs.ru';
    this.apiUrl = `${this.baseUrl}/wp-json/wc/v3`;
  }

  /**
   * Создание заголовков авторизации для WooCommerce API
   */
  private getAuthHeaders(): Record<string, string> {
    const auth = Buffer.from(`${this.consumerKey}:${this.consumerSecret}`).toString('base64');
    
    return {
      'Authorization': `Basic ${auth}`,
      'Content-Type': 'application/json',
      'User-Agent': 'BMGBrand-WooCommerce-Integration/1.0'
    };
  }

  /**
   * Базовый метод для выполнения API запросов
   */
  private async makeRequest<T>(endpoint: string, params: Record<string, any> = {}): Promise<T> {
    try {
      const url = new URL(`${this.apiUrl}${endpoint}`);
      
      // Добавляем параметры к URL
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          url.searchParams.append(key, String(value));
        }
      });

      console.log(`🔗 WooCommerce API запрос: ${url.toString()}`);
      
      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: this.getAuthHeaders()
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error(`❌ WooCommerce API ошибка ${response.status}:`, errorText);
        throw new Error(`WooCommerce API error ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();
      console.log(`✅ WooCommerce API ответ получен, ${Array.isArray(data) ? data.length : 1} элементов`);
      
      return data;
    } catch (error) {
      console.error('❌ Ошибка WooCommerce API запроса:', error);
      throw new Error(`API запрос failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Получение всех товаров с фильтрацией
   */
  async getProducts(params: {
    per_page?: number;
    page?: number;
    search?: string;
    category?: string;
    status?: string;
    stock_status?: string;
  } = {}): Promise<WooCommerceProduct[]> {
    const defaultParams = {
      per_page: 100,
      page: 1,
      status: 'publish',
      ...params
    };

    return await this.makeRequest<WooCommerceProduct[]>('/products', defaultParams);
  }

  /**
   * Получение категорий товаров
   */
  async getCategories(params: { per_page?: number } = {}): Promise<any[]> {
    const defaultParams = {
      per_page: 100,
      ...params
    };

    return await this.makeRequest<any[]>('/products/categories', defaultParams);
  }

  /**
   * Преобразование WooCommerce товара в формат WholesiteProduct для совместимости
   */
  private transformToWholesiteProduct(wooProduct: WooCommerceProduct): WholesiteProduct {
    const price = parseFloat(wooProduct.price) || 0;
    const regularPrice = parseFloat(wooProduct.regular_price) || price;
    const salePrice = parseFloat(wooProduct.sale_price) || 0;

    return {
      id: wooProduct.id.toString(),
      wholesiteSku: wooProduct.sku || wooProduct.id.toString(),
      name: wooProduct.name,
      description: wooProduct.description || wooProduct.short_description,
      price: regularPrice,
      discountPrice: salePrice > 0 ? salePrice : undefined,
      currency: '₽',
      category: wooProduct.categories.length > 0 ? wooProduct.categories[0].name : 'Без категории',
      subcategory: wooProduct.categories.length > 1 ? wooProduct.categories[1].name : undefined,
      availability: wooProduct.stock_status === 'instock',
      stockQuantity: wooProduct.stock_quantity || 0,
      images: wooProduct.images.map(img => img.src),
      specifications: {
        attributes: wooProduct.attributes,
        status: wooProduct.status,
        date_created: wooProduct.date_created,
        date_modified: wooProduct.date_modified
      },
      wholesiteUrl: wooProduct.permalink,
      lastUpdated: new Date()
    };
  }

  /**
   * Основной метод синхронизации - заменяет performFullSync из Puppeteer сервиса
   */
  async performFullSync(
    credentials: WooCommerceCredentials, 
    options: { limit?: number; searchQuery?: string } = {}
  ): Promise<SyncResult> {
    const startTime = Date.now();
    const { limit = 100, searchQuery } = options;
    
    try {
      console.log('🚀 Начинаем синхронизацию через WooCommerce API...');
      
      const syncParams: any = {
        per_page: Math.min(limit, 100), // WooCommerce ограничивает до 100 за раз
        status: 'publish'
      };

      if (searchQuery) {
        syncParams.search = searchQuery;
      }

      // Получаем товары через API
      const wooProducts = await this.getProducts(syncParams);
      
      // Преобразуем в формат WholesiteProduct
      const products = wooProducts.map(product => 
        this.transformToWholesiteProduct(product)
      );

      const duration = Date.now() - startTime;
      
      const result: SyncResult = {
        success: true,
        productsFound: products.length,
        pricesUpdated: products.length, // Все товары считаем обновленными
        newProducts: products.length,
        errors: [],
        summary: `Синхронизировано ${products.length} товаров через WooCommerce API за ${duration}мс`,
        duration,
        products
      };

      console.log('✅ Синхронизация через API завершена:', result.summary);
      return result;
      
    } catch (error) {
      const duration = Date.now() - startTime;
      const errorMessage = error instanceof Error ? error.message : String(error);
      
      console.error('❌ Ошибка синхронизации через API:', errorMessage);
      
      return {
        success: false,
        productsFound: 0,
        pricesUpdated: 0,
        newProducts: 0,
        errors: [errorMessage],
        summary: `Ошибка синхронизации: ${errorMessage}`,
        duration,
        products: []
      };
    }
  }

  /**
   * Проверка подключения к API
   */
  async testConnection(): Promise<{ success: boolean; message: string }> {
    try {
      console.log('🔗 Тестируем подключение к WooCommerce API...');
      
      // Пробуем получить первую страницу товаров
      const products = await this.getProducts({ per_page: 1 });
      
      return {
        success: true,
        message: `Подключение успешно. Найдено товаров в каталоге: ${products.length > 0 ? 'есть' : 'нет'}`
      };
      
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error('❌ Ошибка подключения к WooCommerce API:', errorMessage);
      
      return {
        success: false,
        message: `Ошибка подключения: ${errorMessage}`
      };
    }
  }

  /**
   * Получение вариантов товара (размеры, цвета и т.д.)
   */
  async getProductVariations(productId: number): Promise<WooCommerceVariation[]> {
    try {
      return await this.makeRequest<WooCommerceVariation[]>(`/products/${productId}/variations`);
    } catch (error) {
      console.error(`❌ Ошибка получения вариантов товара ${productId}:`, error);
      return [];
    }
  }

  /**
   * Получение детальной информации о товаре включая варианты
   */
  async getProductDetails(productId: number): Promise<{
    product: WooCommerceProduct;
    variations: WooCommerceVariation[];
  } | null> {
    try {
      console.log(`🔍 Получаем детальную информацию о товаре ${productId}`);
      
      // Получаем основную информацию о товаре
      const product = await this.makeRequest<WooCommerceProduct>(`/products/${productId}`);
      
      // Получаем варианты товара (если есть)
      let variations: WooCommerceVariation[] = [];
      if (product.type === 'variable' && product.variations && product.variations.length > 0) {
        variations = await this.getProductVariations(productId);
      }
      
      return { product, variations };
      
    } catch (error) {
      console.error(`❌ Ошибка получения деталей товара ${productId}:`, error);
      return null;
    }
  }

  /**
   * Нормализует поисковый запрос для лучшего поиска товаров
   */
  private normalizeSearchQuery(query: string): string[] {
    // Приводим к нижнему регистру и убираем лишние пробелы
    let normalized = query.toLowerCase().trim();
    
    // Убираем знаки препинания
    normalized = normalized.replace(/[^\w\s\u0400-\u04FF]/g, ' ');
    
    // Разбиваем на слова
    const words = normalized.split(/\s+/).filter(word => word.length > 1);
    
    // Обрабатываем русские окончания (базовая нормализация)
    const normalizedWords = words.map(word => {
      // Убираем распространенные окончания для приведения к основе
      const endings = ['ом', 'ами', 'ах', 'ой', 'ей', 'ей', 'ы', 'и', 'а', 'о', 'у', 'е'];
      
      for (const ending of endings) {
        if (word.length > ending.length + 2 && word.endsWith(ending)) {
          return word.slice(0, -ending.length);
        }
      }
      return word;
    });
    
    // Убираем дубликаты
    const allTerms = words.concat(normalizedWords);
    return Array.from(new Set(allTerms));
  }

  /**
   * Поиск товаров по запросу - заменяет scrapeProducts
   */
  async searchProducts(searchQuery: string, limit = 50): Promise<WholesiteProduct[]> {
    try {
      console.log(`🔍 Поиск товаров через API: "${searchQuery}"`);
      
      // Нормализуем поисковый запрос
      const searchTerms = this.normalizeSearchQuery(searchQuery);
      console.log(`🔍 Нормализованные термины: [${searchTerms.join(', ')}]`);
      
      let allProducts: WholesiteProduct[] = [];
      const seenIds = new Set<string>();
      
      // Ищем по каждому термину
      for (const term of searchTerms) {
        try {
          const wooProducts = await this.getProducts({
            search: term,
            per_page: Math.min(limit, 100)
          });
          
          const products = wooProducts
            .map(product => this.transformToWholesiteProduct(product))
            .filter(product => {
              if (seenIds.has(product.id)) return false;
              seenIds.add(product.id);
              return true;
            });
          
          allProducts.push(...products);
        } catch (error) {
          console.warn(`⚠️ Ошибка поиска по термину "${term}":`, error);
        }
      }
      
      // Если ничего не найдено, попробуем исходный запрос
      if (allProducts.length === 0) {
        console.log('🔄 Поиск по исходному запросу как fallback...');
        try {
          const wooProducts = await this.getProducts({
            search: searchQuery,
            per_page: Math.min(limit, 100)
          });
          
          const products = wooProducts.map(product => 
            this.transformToWholesiteProduct(product)
          );
          
          allProducts = products;
        } catch (error) {
          console.warn('⚠️ Fallback поиск тоже не удался:', error);
        }
      }
      
      // Ограничиваем результат
      if (allProducts.length > limit) {
        allProducts = allProducts.slice(0, limit);
      }
      
      console.log(`✅ Найдено товаров: ${allProducts.length}`);
      return allProducts;
      
    } catch (error) {
      console.error('❌ Ошибка поиска товаров:', error);
      throw error;
    }
  }

  /**
   * Получение товаров по категории
   */
  async getProductsByCategory(categorySlug: string, limit = 50): Promise<WholesiteProduct[]> {
    try {
      console.log(`📂 Получение товаров категории: "${categorySlug}"`);
      
      // Сначала найдем ID категории по slug
      const categories = await this.getCategories();
      const category = categories.find(cat => cat.slug === categorySlug);
      
      if (!category) {
        console.warn(`⚠️ Категория "${categorySlug}" не найдена`);
        return [];
      }
      
      const wooProducts = await this.getProducts({
        category: category.id.toString(),
        per_page: Math.min(limit, 100)
      });
      
      const products = wooProducts.map(product => 
        this.transformToWholesiteProduct(product)
      );
      
      console.log(`✅ Найдено товаров в категории "${categorySlug}": ${products.length}`);
      return products;
      
    } catch (error) {
      console.error('❌ Ошибка получения товаров категории:', error);
      throw error;
    }
  }
}

// Экспортируем singleton для использования в других частях приложения
export const wooCommerceAPIService = new WooCommerceAPIService();