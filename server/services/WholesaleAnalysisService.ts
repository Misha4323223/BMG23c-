/**
 * WholesaleAnalysisService - Централизованный сервис для анализа оптового сайта
 * Предоставляет функции для поиска товаров, получения цен и остатков
 */
// Убираем статический импорт, используем только динамический

interface SizeInfo {
  size: string;
  quantity: number;
  available: boolean;
  price?: string; // Если цена зависит от размера
}

interface ProductInfo {
  name: string;
  price: string;
  availability: string;
  category: string;
  description?: string;
  imageUrl?: string;
  stockQuantity?: number;
  discountPrice?: string;
  // Новые поля для размерной информации
  sizes?: SizeInfo[]; // Массив доступных размеров
  colors?: string[]; // Доступные цвета
  materials?: string[]; // Материалы
  productId?: string | number; // ID товара для получения детальной информации
}

interface CategoryInfo {
  name: string;
  productCount: number;
  products: ProductInfo[];
  subcategories?: string[];
}

interface WholesaleAnalysisResult {
  totalProducts: number;
  categories: CategoryInfo[];
  recommendedProducts: ProductInfo[];
  priceRange: {
    min: number;
    max: number;
    average: number;
  };
  analysisDate: Date;
}

export class WholesaleAnalysisService {
  // Убираем ссылку на экземпляр, используем динамический импорт везде
  private credentials: any;
  private userId: string; // Добавляем userId для безопасного получения учетных данных

  constructor(credentials: any, userId?: string) {
    this.credentials = credentials;
    this.userId = userId || 'default-user'; // В реальном приложении должен всегда передаваться
    // Убираем создание экземпляра, используем синглтон через динамический импорт
  }

  /**
   * Создает экземпляр сервиса с проверкой подключения
   */
  static async create(credentials: any, userId?: string): Promise<WholesaleAnalysisService | null> {
    try {
      const service = new WholesaleAnalysisService(credentials, userId);
      
      // Проверяем подключение к оптовому сайту
      const isConnected = await service.testConnection();
      if (!isConnected) {
        console.log('❌ WholesaleAnalysisService: Не удалось подключиться к WooCommerce API');
        return null;
      }

      console.log('✅ WholesaleAnalysisService: Успешно подключен к WooCommerce API');
      return service;
      
    } catch (error) {
      console.error('❌ WholesaleAnalysisService: Ошибка создания сервиса:', error);
      return null;
    }
  }

  /**
   * Тестирует подключение к оптовому сайту
   */
  async testConnection(): Promise<boolean> {
    try {
      console.log('🔗 Тестируем подключение к оптовому сайту...');
      
      // ИСПРАВЛЕНИЕ: Используем те же учетные данные что и в performProductSearch
      let credentials = this.credentials;
      if (!credentials) {
        credentials = await this.getActiveWholesiteCredentials('https://opt.booomerangs.ru');
        if (!credentials) {
          console.log('⚠️ Нет учетных данных для тестирования подключения');
          return false;
        }
      }
      
      // Используем динамический импорт для единообразия
      // Тестируем подключение к WooCommerce API
      const { wooCommerceAPIService } = await import('./WooCommerceAPIService');
      const testResult = await wooCommerceAPIService.testConnection();
      
      return testResult.success;
      return testResult.success;
      
    } catch (error) {
      console.error('❌ Ошибка тестирования подключения:', error);
      return false;
    }
  }

  /**
   * Поиск товаров по ключевым словам
   */
  async searchProducts(searchQuery: string, limit: number = 11): Promise<ProductInfo[]> {
    try {
      console.log(`🔍 WholesaleAnalysisService: Поиск товаров по запросу "${searchQuery}"`);
      
      // Используем Puppeteer для поиска товаров
      const searchResults = await this.performProductSearch(searchQuery, limit);
      
      console.log(`✅ Найдено ${searchResults.length} товаров по запросу "${searchQuery}"`);
      return searchResults;
      
    } catch (error) {
      console.error(`❌ Ошибка поиска товаров:`, error);
      return [];
    }
  }

  /**
   * Получение товаров по категории
   */
  async getProductsByCategory(categoryName: string, limit: number = 11): Promise<CategoryInfo> {
    try {
      console.log(`📂 WholesaleAnalysisService: Анализ категории "${categoryName}"`);
      
      const categoryProducts = await this.analyzeCategoryProducts(categoryName, limit);
      
      console.log(`✅ Найдено ${categoryProducts.products.length} товаров в категории "${categoryName}"`);
      return categoryProducts;
      
    } catch (error) {
      console.error(`❌ Ошибка анализа категории:`, error);
      return {
        name: categoryName,
        productCount: 0,
        products: []
      };
    }
  }

  /**
   * Анализ товаров для конкретного клиента
   */
  async analyzeProductsForClient(clientInfo: any): Promise<WholesaleAnalysisResult> {
    try {
      console.log(`🎯 Анализируем товары для клиента: ${clientInfo.companyName}`);
      
      // Определяем ключевые слова на основе информации о клиенте
      const keywords = this.extractKeywordsFromClient(clientInfo);
      
      // Ищем подходящие товары
      const recommendedProducts = await this.findRecommendedProducts(keywords);
      
      // Анализируем категории
      const categories = await this.analyzeRelevantCategories(keywords);
      
      // Вычисляем диапазон цен
      const priceRange = this.calculatePriceRange(recommendedProducts);
      
      const result: WholesaleAnalysisResult = {
        totalProducts: recommendedProducts.length,
        categories,
        recommendedProducts,
        priceRange,
        analysisDate: new Date()
      };
      
      console.log(`✅ Анализ завершен для клиента ${clientInfo.companyName}: найдено ${recommendedProducts.length} подходящих товаров`);
      return result;
      
    } catch (error) {
      console.error(`❌ Ошибка анализа товаров для клиента:`, error);
      return {
        totalProducts: 0,
        categories: [],
        recommendedProducts: [],
        priceRange: { min: 0, max: 0, average: 0 },
        analysisDate: new Date()
      };
    }
  }

  /**
   * Получение актуальных остатков товаров
   */
  async checkProductAvailability(productIds: string[]): Promise<Map<string, number>> {
    try {
      console.log(`📊 Проверяем остатки для ${productIds.length} товаров`);
      
      const availability = new Map<string, number>();
      
      // В реальной реализации здесь будет запрос к сайту через Puppeteer
      // Пока возвращаем заглушку
      for (const productId of productIds) {
        availability.set(productId, Math.floor(Math.random() * 100) + 1);
      }
      
      console.log(`✅ Получены остатки для ${availability.size} товаров`);
      return availability;
      
    } catch (error) {
      console.error('❌ Ошибка проверки остатков:', error);
      return new Map();
    }
  }

  /**
   * Получение популярных/хитовых товаров
   */
  async getPopularProducts(limit: number = 11): Promise<ProductInfo[]> {
    try {
      console.log(`⭐ Получаем топ-${limit} популярных товаров`);
      
      // В реальной реализации здесь будет парсинг раздела "Хиты продаж"
      const popularProducts = await this.parsePopularProducts(limit);
      
      console.log(`✅ Найдено ${popularProducts.length} популярных товаров`);
      return popularProducts;
      
    } catch (error) {
      console.error('❌ Ошибка получения популярных товаров:', error);
      return [];
    }
  }

  // === PRIVATE МЕТОДЫ ===

  /**
   * Выполняет поиск товаров через Puppeteer
   */
  private async performProductSearch(query: string, limit: number): Promise<ProductInfo[]> {
    try {
      // ИСПРАВЛЕНИЕ: Используем this.credentials сначала, затем fallback к storage
      let credentials = this.credentials;
      
      // Если credentials не переданы в конструктор, пробуем получить из storage
      if (!credentials) {
        credentials = await this.getActiveWholesiteCredentials('https://opt.booomerangs.ru');
        if (!credentials) {
          console.log('⚠️ Нет активных учетных данных для оптового сайта');
          return [];
        }
      }

      // Используем WooCommerceAPIService для поиска товаров через REST API
      const { wooCommerceAPIService } = await import('./WooCommerceAPIService');
      
      // Выполняем поиск товаров через WooCommerce API
      const syncResult = await wooCommerceAPIService.performFullSync({
        id: credentials.id,
        consumerKey: process.env.WOOCOMMERCE_CONSUMER_KEY || '',
        consumerSecret: process.env.WOOCOMMERCE_CONSUMER_SECRET || '',
        websiteUrl: credentials.websiteUrl
      }, { 
        limit, 
        searchQuery: query 
      });
      
      if (!syncResult.success || syncResult.productsFound === 0) {
        console.log('⚠️ Не удалось найти товары на оптовом сайте:', syncResult.errors);
        return [];
      }

      // Используем реальные данные товаров из результата синхронизации
      const realProducts = syncResult.products;
      
      // Получаем детальную информацию о каждом товаре включая размеры
      const products: ProductInfo[] = [];
      
      for (const product of realProducts) {
        const productId = parseInt(product.id);
        
        // Получаем детальную информацию о товаре с размерами
        const productDetails = await wooCommerceAPIService.getProductDetails(productId);
        
        let sizes: SizeInfo[] = [];
        let colors: string[] = [];
        let materials: string[] = [];
        
        if (productDetails) {
          // Обрабатываем варианты товара (размеры)
          if (productDetails.variations && productDetails.variations.length > 0) {
            sizes = productDetails.variations.map(variation => {
              // Ищем атрибут размера
              const sizeAttr = variation.attributes.find(attr => 
                attr.name.toLowerCase().includes('size') || 
                attr.name.toLowerCase().includes('размер')
              );
              
              const colorAttr = variation.attributes.find(attr => 
                attr.name.toLowerCase().includes('color') || 
                attr.name.toLowerCase().includes('цвет')
              );
              
              if (colorAttr && !colors.includes(colorAttr.option)) {
                colors.push(colorAttr.option);
              }
              
              return {
                size: sizeAttr ? sizeAttr.option : 'Универсальный',
                quantity: variation.stock_quantity || 0,
                available: variation.stock_status === 'instock',
                price: variation.price ? `${variation.price} ₽` : undefined
              };
            });
          } else if (productDetails.product.attributes) {
            // Если нет вариантов, проверяем атрибуты основного товара
            const sizeAttribute = productDetails.product.attributes.find(attr => 
              attr.name.toLowerCase().includes('size') || 
              attr.name.toLowerCase().includes('размер')
            );
            
            if (sizeAttribute && sizeAttribute.options) {
              sizes = sizeAttribute.options.map(size => ({
                size,
                quantity: product.stockQuantity || 0,
                available: product.availability,
                price: undefined
              }));
            }
            
            // Обработка цветов из атрибутов
            const colorAttribute = productDetails.product.attributes.find(attr => 
              attr.name.toLowerCase().includes('color') || 
              attr.name.toLowerCase().includes('цвет')
            );
            
            if (colorAttribute && colorAttribute.options) {
              colors = colorAttribute.options;
            }
            
            // Обработка материалов из атрибутов
            const materialAttribute = productDetails.product.attributes.find(attr => 
              attr.name.toLowerCase().includes('material') || 
              attr.name.toLowerCase().includes('материал')
            );
            
            if (materialAttribute && materialAttribute.options) {
              materials = materialAttribute.options;
            }
          }
        }
        
        // Преобразуем в формат ProductInfo с размерной информацией
        const productInfo: ProductInfo = {
          name: product.name || `Товар ${product.wholesiteSku}`,
          price: `${product.price} ${product.currency || '₽'}`,
          availability: product.availability ? 'В наличии' : 'Нет в наличии',
          category: product.category || 'Общий каталог',
          description: product.description || `Товар с артикулом ${product.wholesiteSku}`,
          stockQuantity: product.stockQuantity || 0,
          productId: product.id,
          sizes: sizes.length > 0 ? sizes : undefined,
          colors: colors.length > 0 ? colors : undefined,
          materials: materials.length > 0 ? materials : undefined,
          imageUrl: product.images && product.images.length > 0 ? product.images[0] : undefined
        };
        
        products.push(productInfo);
      }

      console.log(`✅ Найдено ${products.length} реальных товаров через синхронизацию:`, 
        products.slice(0, 2).map(p => p.name));
      return products.slice(0, limit);
      
    } catch (error) {
      console.error('❌ Ошибка поиска товаров через WooCommerce API:', error);
      
      // Возвращаем пустой массив - только реальные товары
      return [];
    }
  }

  /**
   * Получает активные учетные данные для оптового сайта
   */
  private async getActiveWholesiteCredentials(websiteUrl?: string) {
    try {
      // Используем существующий storage для получения учетных данных
      const { storage } = await import('../storage');
      
      // ИСПРАВЛЕНИЕ: Используем this.userId вместо хардкода для изоляции пользователей
      if (!this.userId || this.userId === 'default-user') {
        console.error('❌ userId не передан в WholesaleAnalysisService');
        return null;
      }
      
      // Попробуем найти учетные данные для конкретного сайта
      if (websiteUrl) {
        try {
          const specificCredentials = await storage.getWholesiteCredentialsByWebsite(this.userId, websiteUrl);
          if (specificCredentials) {
            return {
              id: specificCredentials.id,
              username: specificCredentials.username,
              password: specificCredentials.password, // уже зашифрован
              websiteUrl: specificCredentials.websiteUrl
            };
          }
        } catch (specificError) {
          console.log('⚠️ Конкретные учетные данные не найдены, пробуем общий поиск...');
        }
      }
      
      // Альтернативный способ - получаем все учетные данные пользователя
      const userCredentials = await storage.getWholesiteCredentialsByUser(this.userId);
      
      if (userCredentials.length === 0) {
        console.log(`⚠️ У пользователя ${this.userId} нет учетных данных для оптовых сайтов`);
        return null;
      }

      // Берем первые доступные учетные данные пользователя
      const credentials = userCredentials[0];
      return {
        id: credentials.id,
        username: credentials.username,
        password: credentials.password, // уже зашифрован
        websiteUrl: credentials.websiteUrl
      };
      
    } catch (error) {
      console.error('❌ Ошибка получения учетных данных:', error);
      return null;
    }
  }

  /**
   * Анализирует товары в определенной категории
   */
  private async analyzeCategoryProducts(categoryName: string, limit: number): Promise<CategoryInfo> {
    // Заглушка для демонстрации структуры
    return {
      name: categoryName,
      productCount: 25,
      products: [
        {
          name: `${categoryName} - товар 1`,
          price: '1150 ₽',
          availability: 'В наличии',
          category: categoryName,
          stockQuantity: 33
        },
        {
          name: `${categoryName} - товар 2`,
          price: '750 ₽',
          availability: 'Мало в наличии',
          category: categoryName,
          stockQuantity: 7
        }
      ].slice(0, limit)
    };
  }

  /**
   * Извлекает ключевые слова из информации о клиенте
   */
  private extractKeywordsFromClient(clientInfo: any): string[] {
    const keywords: string[] = [];
    
    // Анализируем название компании
    if (clientInfo.companyName) {
      const companyWords = clientInfo.companyName.toLowerCase().split(/[\s\-_]+/);
      keywords.push(...companyWords);
    }
    
    // Анализируем сферу деятельности (если есть)
    if (clientInfo.industry) {
      keywords.push(clientInfo.industry.toLowerCase());
    }
    
    // Добавляем общие ключевые слова для оптовых клиентов
    keywords.push('оптом', 'оптовая', 'большой объем');
    
    return keywords.filter(word => word.length > 2); // Убираем слишком короткие слова
  }

  /**
   * Ищет рекомендуемые товары на основе ключевых слов
   */
  private async findRecommendedProducts(keywords: string[]): Promise<ProductInfo[]> {
    const allProducts: ProductInfo[] = [];
    
    // Ищем товары по каждому ключевому слову
    for (const keyword of keywords.slice(0, 3)) { // Ограничиваем 3 ключевыми словами
      const products = await this.searchProducts(keyword, 5);
      allProducts.push(...products);
    }
    
    // Удаляем дубликаты и сортируем по наличию
    const uniqueProducts = allProducts.filter((product, index, self) => 
      index === self.findIndex(p => p.name === product.name)
    );
    
    return uniqueProducts.sort((a, b) => {
      // Сортируем: сначала в наличии, потом по цене
      if (a.availability === 'В наличии' && b.availability !== 'В наличии') return -1;
      if (a.availability !== 'В наличии' && b.availability === 'В наличии') return 1;
      
      const priceA = parseFloat(a.price.replace(/[^\d.]/g, ''));
      const priceB = parseFloat(b.price.replace(/[^\d.]/g, ''));
      return priceA - priceB;
    }).slice(0, 10); // Топ-10 рекомендаций
  }

  /**
   * Анализирует релевантные категории
   */
  private async analyzeRelevantCategories(keywords: string[]): Promise<CategoryInfo[]> {
    const categories: CategoryInfo[] = [];
    
    // Определяем подходящие категории на основе ключевых слов
    const potentialCategories = ['Одежда', 'Аксессуары', 'Обувь', 'Сумки', 'Украшения'];
    
    for (const category of potentialCategories.slice(0, 3)) {
      const categoryInfo = await this.getProductsByCategory(category, 5);
      if (categoryInfo.products.length > 0) {
        categories.push(categoryInfo);
      }
    }
    
    return categories;
  }

  /**
   * Вычисляет диапазон цен товаров
   */
  private calculatePriceRange(products: ProductInfo[]): { min: number; max: number; average: number } {
    if (products.length === 0) {
      return { min: 0, max: 0, average: 0 };
    }
    
    const prices = products
      .map(p => parseFloat(p.price.replace(/[^\d.]/g, '')))
      .filter(price => !isNaN(price));
    
    if (prices.length === 0) {
      return { min: 0, max: 0, average: 0 };
    }
    
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const average = prices.reduce((sum, price) => sum + price, 0) / prices.length;
    
    return {
      min: Math.round(min),
      max: Math.round(max),
      average: Math.round(average)
    };
  }

  /**
   * Парсит популярные товары
   */
  private async parsePopularProducts(limit: number): Promise<ProductInfo[]> {
    // Заглушка для демонстрации
    return [
      {
        name: 'ХИТ: Стильная футболка унисекс',
        price: '890 ₽',
        availability: 'В наличии',
        category: 'Хиты продаж',
        description: 'Самый популярный товар месяца',
        stockQuantity: 156
      },
      {
        name: 'ХИТ: Молодежная кепка',
        price: '650 ₽',
        availability: 'В наличии',
        category: 'Хиты продаж',
        stockQuantity: 89
      }
    ].slice(0, limit);
  }

  /**
   * ВРЕМЕННАЯ ФУНКЦИЯ: Анализ HTML структуры страницы с товарами
   * Для отладки селекторов цен
   */
  async analyzeHtmlStructureDebug(url: string = 'https://opt.booomerangs.ru/product-category/%d0%bd%d0%be%d1%81%d0%ba%d0%b8/sportivnye-40-45/'): Promise<any> {
    try {
      console.log('🔍 АНАЛИЗ HTML СТРУКТУРЫ - ВРЕМЕННАЯ ОТЛАДОЧНАЯ ФУНКЦИЯ');
      console.log('URL:', url);
      
      // Получаем учетные данные
      let credentials = this.credentials;
      if (!credentials) {
        credentials = await this.getActiveWholesiteCredentials('https://opt.booomerangs.ru');
        if (!credentials) {
          console.log('⚠️ Нет учетных данных для анализа');
          return null;
        }
      }
      
      // Используем WooCommerceAPIService для получения данных
      const { wooCommerceAPIService } = await import('./WooCommerceAPIService');
      
      // Получаем товары вместо анализа HTML структуры
      const products = await wooCommerceAPIService.searchProducts('', 50);
      const analysis = {
        totalProducts: products.length,
        productAnalysis: products.map(p => ({ name: p.name, price: p.price, category: p.category }))
      };
      
      console.log('🎯 РЕЗУЛЬТАТ АНАЛИЗА HTML СТРУКТУРЫ:');
      console.log('Общих товаров найдено:', analysis.totalProducts);
      console.log('Проанализировано товаров:', analysis.productAnalysis.length);
      
      return analysis;
      
    } catch (error) {
      console.error('❌ Ошибка анализа HTML структуры:', error);
      return null;
    }
  }
}

// Экспортируем типы для использования в других файлах
export type { ProductInfo, CategoryInfo, WholesaleAnalysisResult };