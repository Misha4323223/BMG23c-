/**
 * WholesitePuppeteerService - Автоматизация работы с оптовым сайтом через Puppeteer
 * Реализует вход на сайт, парсинг товаров и всей связанной информации
 */
import puppeteer, { Browser, Page, ElementHandle } from 'puppeteer';
import { decryptPassword } from './WholesiteEncryptionService';
import { safelog } from './WholesiteEncryptionService';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

export interface WholesiteCredentials {
  id: string;
  username: string;
  password: string; // зашифрованный
  websiteUrl: string;
}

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

export class WholesitePuppeteerService {
  private page: Page | null = null;
  private browser: Browser | null = null;
  private isLoggedIn: boolean = false;
  private currentCredentials: WholesiteCredentials | null = null;

  constructor() {
    // Убираем singleton подход для безопасности
  }
  
  /**
   * Валидация URL для защиты от SSRF атак
   */
  private validateWebsiteUrl(url: string): boolean {
    try {
      const parsedUrl = new URL(url);
      
      // Только HTTPS для безопасности
      if (parsedUrl.protocol !== 'https:') {
        throw new Error('Only HTTPS URLs are allowed');
      }
      
      // Белый список доменов для защиты от SSRF
      const allowedDomains = [
        'opt.booomerangs.ru',
        'booomerangs.ru',
        // Добавьте другие разрешенные домены по необходимости
      ];
      
      const isAllowed = allowedDomains.some(domain => 
        parsedUrl.hostname === domain || 
        parsedUrl.hostname.endsWith('.' + domain)
      );
      
      if (!isAllowed) {
        throw new Error(`Domain ${parsedUrl.hostname} is not in whitelist`);
      }
      
      return true;
    } catch (error) {
      safelog('❌ Invalid website URL:', { url, error: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  /**
   * Создание изолированного браузера и страницы для безопасности
   */
  private async createSecureBrowser(): Promise<{ browser: Browser; page: Page }> {
    try {
      safelog('🚀 Запуск изолированного Puppeteer браузера...');
      
      // Динамически находим путь к Chromium
      let executablePath: string | undefined;
      try {
        const { stdout: chromiumPath } = await execAsync('which chromium');
        executablePath = chromiumPath.trim();
        safelog('✅ Найден Chromium:', { executablePath });
      } catch (error) {
        safelog('⚠️ Chromium не найден, используем Puppeteer по умолчанию:', error);
        // Оставляем executablePath undefined для использования встроенного браузера
      }
      
      const browser = await puppeteer.launch({
        headless: true,
        executablePath, // Используем найденный путь или undefined для Puppeteer по умолчанию
        args: [
          '--no-sandbox',                  // Критично для Replit
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--no-first-run',
          '--disable-gpu',
          '--disable-web-security',       // Дополнительно для стабильности
          '--disable-features=VizDisplayCompositor'
        ],
        timeout: 60000
      });
      
      // Создаем изолированный контекст для каждой операции
      const context = await browser.createBrowserContext();
      let page = await context.newPage();
      
      // Настройка User-Agent
      await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36');
      
      // Настройка viewport
      await page.setViewport({ width: 1366, height: 768 });
      
      // Настройка таймаутов
      await page.setDefaultTimeout(30000);
      await page.setDefaultNavigationTimeout(30000);
      
      safelog('✅ Изолированный браузер успешно запущен');
      return { browser, page };
    } catch (error) {
      safelog('❌ Ошибка при запуске браузера:', error);
      throw new Error(`Failed to launch browser: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Вход на оптовый сайт
   */
  async loginToWholesiteSite(credentials: WholesiteCredentials): Promise<{ success: boolean; message: string }> {
    // Валидируем URL
    if (!this.validateWebsiteUrl(credentials.websiteUrl)) {
      return { success: false, message: 'Недопустимый URL сайта' };
    }
    
    let browser: Browser | null = null;
    try {
      safelog('🔐 Начинаем процедуру входа на оптовый сайт...');
      
      const { browser: newBrowser, page: initialPage } = await this.createSecureBrowser();
      let page = initialPage;
      browser = newBrowser;
      const decryptedPassword = decryptPassword(credentials.password);
      
      // Переходим на главную страницу сайта
      safelog('🌐 Переходим на страницу входа:', { url: credentials.websiteUrl });
      await page.goto(credentials.websiteUrl, { 
        waitUntil: 'networkidle2',
        timeout: 30000 
      });
      
      // Ждем загрузки страницы
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      // Ищем поля для входа - специальные селекторы для WordPress
      const loginSelectors = [
        'input[name="log"]',           // WordPress стандартное поле username
        'input[name="user_login"]',    // Альтернативное поле WordPress  
        'input[name="login"]',
        'input[name="username"]', 
        'input[name="email"]',
        'input[type="email"]',
        '#user_login',                 // WordPress ID
        '#log',                        // WordPress ID
        '#login',
        '#username',
        '#email',
        '.login input',
        '.auth input[type="text"]',
        '.form-login input[type="text"]'
      ];
      
      const passwordSelectors = [
        'input[name="pwd"]',           // WordPress стандартное поле пароля
        'input[name="user_pass"]',     // Альтернативное поле WordPress
        'input[name="password"]',
        'input[type="password"]',
        '#user_pass',                  // WordPress ID
        '#pwd',                        // WordPress ID  
        '#password',
        '.password',
        '.auth input[type="password"]',
        '.form-login input[type="password"]'
      ];
      
      let loginField = null;
      let passwordField = null;
      
      // Находим поле логина
      for (const selector of loginSelectors) {
        try {
          loginField = await page.$(selector);
          if (loginField) {
            safelog('✅ Найдено поле логина:', { selector });
            break;
          }
        } catch (e) {
          // Игнорируем ошибки поиска
        }
      }
      
      // Находим поле пароля
      for (const selector of passwordSelectors) {
        try {
          passwordField = await page.$(selector);
          if (passwordField) {
            safelog('✅ Найдено поле пароля:', { selector });
            break;
          }
        } catch (e) {
          // Игнорируем ошибки поиска
        }
      }
      
      if (!loginField || !passwordField) {
        throw new Error('Не найдены поля для входа на сайт');
      }
      
      // Вводим данные для входа с дополнительными проверками
      try {
        // Умное ожидание: ждем готовности DOM и элементов
        await page.waitForFunction(() => {
          return document.readyState === 'complete';
        }, { timeout: 5000 });
        
        // Дополнительная небольшая пауза для интерактивности
        await new Promise(resolve => setTimeout(resolve, 1000));
        
        safelog('✅ Элементы готовы к взаимодействию');
        
        // Закрываем возможные попапы и модальные окна
        const popupSelectors = [
          '[data-dismiss="modal"]',
          '.modal-close',
          '.close-button',
          '.cookie-accept',
          '.accept-cookies',
          '.gdpr-accept',
          '[aria-label="Close"]',
          '.popup-close',
          '.overlay-close'
        ];
        
        for (const selector of popupSelectors) {
          try {
            const element = await page.$(selector);
            if (element) {
              await element.click();
              safelog('🚪 Закрыт попап:', { selector });
              await new Promise(resolve => setTimeout(resolve, 500));
            }
          } catch (e) {
            // Игнорируем если не найден
          }
        }
        
        // Используем найденные элементы напрямую
        try {
          // Прокрутка к полю логина для видимости
          await page.evaluate((element) => {
            (element as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'center' });
          }, loginField);
          await new Promise(resolve => setTimeout(resolve, 1000));
          
          // Очищаем поле и вводим логин
          await loginField.click({ delay: 100 });
          await page.evaluate((element) => {
            (element as HTMLInputElement).value = '';
          }, loginField);
          await loginField.type(credentials.username, { delay: 50 });
          
          safelog('✅ Логин введен в найденное поле');
          
          // Вводим пароль в найденное поле
          await passwordField.click({ delay: 100 });
          await page.evaluate((element) => {
            (element as HTMLInputElement).value = '';
          }, passwordField);
          await passwordField.type(decryptedPassword, { delay: 50 });
          
          safelog('✅ Пароль введен в найденное поле');
          
        } catch (directInputError) {
          safelog('❌ Ошибка прямого ввода в найденные поля:', directInputError);
          throw new Error('Не удалось заполнить найденные поля входа');
        }
        
      } catch (clickError) {
        safelog('❌ Ошибка при клике на поля:', clickError);
        throw new Error(`Не удалось заполнить поля входа: ${clickError instanceof Error ? clickError.message : String(clickError)}`);
      }
      
      // Ищем кнопку входа (убрали :contains как неподдерживаемые)
      const submitSelectors = [
        'input[type="submit"]',
        'button[type="submit"]',
        '.btn-login',
        '.login-btn',
        '.submit',
        '.auth button',
        '.form-login button'
      ];
      
      let submitButton = null;
      for (const selector of submitSelectors) {
        try {
          submitButton = await page.$(selector);
          if (submitButton) {
            safelog('✅ Найдена кнопка входа:', { selector });
            break;
          }
        } catch (e) {
          // Игнорируем ошибки поиска
        }
      }
      
      // Настраиваем обработчики для отслеживания новых вкладок/целей
      let newPage: Page | null = null;
      const handleTargetCreated = async (target: any) => {
        if (target.type() === 'page') {
          try {
            const candidatePage = await target.page();
            if (candidatePage) {
              const url = candidatePage.url();
              if (url && url.includes(credentials.websiteUrl.replace('https://', ''))) {
                safelog('🎯 Обнаружена новая страница после входа:', { url });
                newPage = candidatePage;
              }
            }
          } catch (e) {
            // Игнорируем ошибки получения страницы
          }
        }
      };
      
      browser.on('targetcreated', handleTargetCreated);
      
      // Отправляем форму с ожиданием навигации
      try {
        const navigationPromise = page.waitForNavigation({ 
          waitUntil: 'networkidle2', 
          timeout: 30000 
        }).catch(() => {
          safelog('⚠️ waitForNavigation timeout, продолжаем...');
        });
        
        if (!submitButton) {
          await passwordField.press('Enter');
        } else {
          await submitButton.click();
        }
        
        await navigationPromise;
        
        // Если появилась новая страница, переключаемся на неё
        if (newPage) {
          try {
            const newPageUrl = newPage.url();
            if (newPageUrl && newPageUrl !== 'about:blank') {
              safelog('🔄 Переключаемся на новую страницу');
              const oldPage = page;
              page = newPage;
              await oldPage.close();
            }
          } catch (e) {
            // Игнорируем ошибки при работе с новой страницей
          }
        }
        
      } finally {
        browser.off('targetcreated', handleTargetCreated);
      }
      
      // Дополнительная проверка - если все еще на about:blank, принудительно переходим
      if (page.url() === 'about:blank') {
        safelog('🔄 Страница все еще about:blank, принудительно переходим на сайт');
        await page.goto(credentials.websiteUrl, { waitUntil: 'networkidle2', timeout: 15000 });
      }
      
      // Проверяем успешность входа и сохраняем состояние страницы
      const currentUrl = page.url();
      const pageContent = await page.content();
      const pageTitle = await page.title();
      
      safelog('🔍 Проверяем состояние страницы после входа:', { 
        currentUrl, 
        title: pageTitle,
        hasContent: pageContent.length > 1000 
      });
      
      // Проверяем признаки неудачного входа
      const loginFailed = currentUrl.includes('wp-login.php') || 
                         pageTitle.toLowerCase().includes('войти') ||
                         pageContent.includes('неверный логин') ||
                         pageContent.includes('incorrect username') ||
                         pageContent.includes('ошибка входа');
      
      if (loginFailed) {
        // Ищем конкретную ошибку входа
        const errorMessage = await page.evaluate(() => {
          const errorElements = [
            document.querySelector('.login_error'),
            document.querySelector('#login_error'),
            document.querySelector('.error'),
            document.querySelector('[class*="error"]')
          ];
          
          for (const el of errorElements) {
            if (el && el.textContent?.trim()) {
              return el.textContent.trim();
            }
          }
          return null;
        });
        
        safelog('❌ Обнаружена ошибка входа:', { errorMessage, currentUrl });
        this.isLoggedIn = false;
        return { success: false, message: `Вход не удался: ${errorMessage || 'Остались на странице входа'}` };
      }
      
      // Индикаторы успешного входа
      const successIndicators = [
        'личный кабинет',
        'личного кабинета',
        'мой аккаунт',           // ИСПРАВЛЕНИЕ: добавлено для WordPress my-account
        'моего аккаунта',
        'my-account',
        '/my-account/',          // URL индикатор
        'каталог',
        'товары',
        'logout',
        'выйти',
        'профиль',
        'заказы'
      ];
      
      // Индикаторы ошибки входа
      const errorIndicators = [
        'неверный пароль',
        'неправильный логин',
        'ошибка входа',
        'неверные данные',
        'error',
        'incorrect'
      ];
      
      const contentLower = pageContent.toLowerCase();
      const titleLower = pageTitle.toLowerCase();
      
      // ИСПРАВЛЕНИЕ: Сильные индикаторы успеха на основе URL и заголовка
      const urlSuccessIndicators = [
        '/my-account/',
        '/account/',
        '/dashboard/',
        '/profile/',
        '/cabinet/'
      ];
      
      const hasUrlSuccess = urlSuccessIndicators.some(indicator => 
        currentUrl.includes(indicator)
      );
      
      const hasContentSuccess = successIndicators.some(indicator => 
        contentLower.includes(indicator) || titleLower.includes(indicator)
      );
      
      const hasErrorIndicator = errorIndicators.some(indicator => 
        contentLower.includes(indicator)
      );
      
      // ИСПРАВЛЕНИЕ: URL-based успех имеет приоритет над контент-ошибками
      if (hasUrlSuccess) {
        safelog('✅ Успешный вход определен по URL:', { currentUrl, pageTitle });
        this.browser = browser;
        this.page = page;
        this.isLoggedIn = true;
        this.currentCredentials = credentials;
        return { success: true, message: 'Успешный вход на сайт' };
      }
      
      if (hasErrorIndicator && !hasContentSuccess) {
        this.isLoggedIn = false;
        return { success: false, message: 'Неверные данные для входа' };
      }
      
      if (hasContentSuccess || currentUrl !== credentials.websiteUrl) {
        safelog('✅ Успешный вход на оптовый сайт');
        this.browser = browser;
        this.page = page;
        this.isLoggedIn = true;
        this.currentCredentials = credentials;
        return { success: true, message: 'Успешный вход на сайт' };
      }
      
      return { success: false, message: 'Не удалось определить результат входа' };
      
    } catch (error) {
      safelog('❌ Ошибка при входе на сайт:', error);
      // Закрываем браузер только в случае ошибки
      if (browser) {
        try {
          await browser.close();
        } catch (e) {
          safelog('❌ Ошибка при закрытии браузера:', e);
        }
      }
      return { 
        success: false, 
        message: `Ошибка входа: ${error instanceof Error ? error.message : String(error)}` 
      };
    }
  }

  /**
   * Парсинг товаров с сайта - использует ТОЛЬКО авторизованную страницу this.page
   */
  async scrapeProducts(credentials: WholesiteCredentials, limit = 100): Promise<WholesiteProduct[]> {
    try {
      safelog('📦 Начинаем парсинг товаров...', { limit });
      const products: WholesiteProduct[] = [];
      
      // Проверяем что у нас есть авторизованная страница
      if (!this.page) {
        throw new Error('Нет активной авторизованной страницы для парсинга');
      }

      // Проверяем что мы на правильной странице
      const currentUrl = this.page.url();
      safelog('🔍 Текущий URL перед парсингом:', { currentUrl });
      
      if (currentUrl === 'about:blank' || !currentUrl.includes(credentials.websiteUrl.replace('https://', ''))) {
        safelog('⚠️ Страница не загружена правильно, пробуем перейти на главную');
        await this.page.goto(credentials.websiteUrl, { waitUntil: 'networkidle2', timeout: 15000 });
        
        // Ждем загрузки и проверяем снова
        await new Promise(resolve => setTimeout(resolve, 3000));
        const newUrl = this.page.url();
        safelog('✅ Новый URL после перехода:', { newUrl });
      }
      
      // Специальная логика для opt.booomerangs.ru
      if (credentials.websiteUrl.includes('opt.booomerangs.ru')) {
        await this.scrapeFromBooomerangs(this.page, products, limit, credentials);
      } else {
        // Общая логика для других сайтов
        await this.scrapeFromGenericSite(this.page, products, limit, credentials);
      }
      
      safelog('✅ Парсинг товаров завершен:', { found: products.length });
      return products;
      
    } catch (error) {
      safelog('❌ Ошибка при парсинге товаров:', error);
      throw new Error(`Ошибка парсинга: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Специальный парсинг для opt.booomerangs.ru
   */
  private async scrapeFromBooomerangs(page: Page, products: WholesiteProduct[], limit: number, credentials: WholesiteCredentials) {
    try {
      safelog('🎯 Специальный парсинг для opt.booomerangs.ru');
      
      // Улучшенная логика ожидания после авторизации
      await this.waitForPageReady(page);
      
      // Отладка: анализируем DOM структуру страницы
      await this.debugDOMStructure(page);
      
      // Ищем реальное меню категорий вместо жестких URL
      await this.findAndNavigateToCategories(page);
      
      // Ищем форму поиска и пробуем поискать товары
      await this.trySearchProducts(page);
      
      // Парсим товары с текущей страницы
      await this.parseProductsFromCurrentPage(page, products, limit, credentials);
      
    } catch (error) {
      safelog('❌ Ошибка специального парсинга Booomerangs:', error);
    }
  }

  /**
   * Ожидает полной загрузки страницы после авторизации
   */
  private async waitForPageReady(page: Page) {
    try {
      // Ждем готовности DOM
      await page.waitForFunction(() => document.readyState === 'complete', { timeout: 10000 });
      
      // Дополнительное ожидание для динамического контента
      await new Promise(resolve => setTimeout(resolve, 5000));
      
      // Проверяем что мы успешно авторизованы (нет форм входа)
      const loginForm = await page.$('input[type="password"]');
      if (!loginForm) {
        safelog('✅ Авторизация подтверждена - форма входа отсутствует');
      }
      
      safelog('✅ Страница готова к навигации');
    } catch (error) {
      safelog('⚠️ Ошибка ожидания готовности страницы:', error);
      // Продолжаем работу даже при ошибке
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  }

  /**
   * Отладочная функция для анализа DOM структуры сайта
   */
  private async debugDOMStructure(page: Page) {
    try {
      safelog('🔍 Анализируем DOM структуру страницы...');
      
      const domInfo = await page.evaluate(() => {
        const allLinks = Array.from(document.querySelectorAll('a'));
        const allForms = Array.from(document.querySelectorAll('form'));
        const allProducts = Array.from(document.querySelectorAll('[class*="product"], [class*="item"], [class*="woocommerce"]'));
        const allSearchInputs = Array.from(document.querySelectorAll('input[type="search"], input[name*="search"], input[placeholder*="поиск"], input[placeholder*="search"]'));
        
        return {
          url: window.location.href,
          title: document.title,
          linksWithText: allLinks.slice(0, 10).map(link => ({
            href: link.href,
            text: link.textContent?.trim().slice(0, 50),
            classes: link.className
          })),
          formsInfo: allForms.map(form => ({
            action: form.action,
            method: form.method,
            classes: form.className,
            inputs: Array.from(form.querySelectorAll('input')).map(input => {
              const inputEl = input as HTMLInputElement;
              return {
                type: inputEl.type,
                name: inputEl.name,
                placeholder: inputEl.placeholder
              };
            })
          })),
          productElements: allProducts.slice(0, 5).map(el => ({
            tagName: el.tagName,
            classes: el.className,
            text: el.textContent?.trim().slice(0, 100)
          })),
          searchInputs: allSearchInputs.map(input => {
            const inputEl = input as HTMLInputElement;
            return {
              type: inputEl.type,
              name: inputEl.name,
              placeholder: inputEl.placeholder,
              classes: inputEl.className
            };
          })
        };
      });
      
      safelog('📊 DOM анализ завершен:', domInfo);
      return domInfo;
    } catch (error) {
      safelog('❌ Ошибка анализа DOM:', error);
      return null;
    }
  }

  /**
   * Ищет и переходит к разделу категорий на opt.booomerangs.ru
   */
  private async findAndNavigateToCategories(page: Page) {
    try {
      // Обновленные селекторы на основе реального скриншота opt.booomerangs.ru
      safelog('🔍 Ищем раздел категорий в навигации...');
      
      // Ищем главное меню "Каталог" используя только CSS селекторы
      const catalogMenuSelectors = [
        'a[title*="Каталог"]',            // По атрибуту title
        'nav a',                           // Любая ссылка в навигации
        'header a',                        // Ссылки в шапке
        '.navigation a',                   // Навигационные ссылки
        '.menu-item a',                    // Элементы меню
        '.elementor-nav-menu a',           // Elementor меню
        '.main-navigation a'               // Основная навигация
      ];
      
      
      // Ищем главное меню "Каталог" по тексту
      const catalogFound = await page.evaluate(() => {
        const links = Array.from(document.querySelectorAll('a'));
        const catalogLink = links.find(link => {
          const text = link.textContent?.trim() || '';
          return text === 'Каталог' || text === 'каталог';
        });
        return catalogLink ? { 
          href: catalogLink.href, 
          text: catalogLink.textContent,
          hasDropdown: !!catalogLink.parentElement?.querySelector('ul, .dropdown, .submenu')
        } : null;
      });
      
      if (catalogFound) {
        safelog('✅ Найдено меню Каталог:', catalogFound);
        
        // Если есть выпадающее меню, наводим курсор через ElementHandle для надежности  
        if (catalogFound.hasDropdown) {
          try {
            // Находим элемент через селектор и наводим курсор правильно
            const catalogElement = await page.evaluateHandle(() => {
              const links = Array.from(document.querySelectorAll('a'));
              return links.find(link => {
                const text = link.textContent?.trim() || '';
                return text === 'Каталог' || text === 'каталог' || text.toLowerCase().includes('каталог');
              });
            });
            
            if (catalogElement) {
              await (catalogElement as any).hover();
              safelog('✅ Наведен курсор на элемент каталога через ElementHandle');
            }
          } catch (hoverError) {
            safelog('⚠️ Ошибка наведения курсора, используем альтернативный способ');
            // Fallback через dispatching события  
            await page.evaluate(() => {
              const links = Array.from(document.querySelectorAll('a'));
              const catalogLink = links.find(link => {
                const text = link.textContent?.trim() || '';
                return text === 'Каталог' || text === 'каталог' || text.toLowerCase().includes('каталог');
              });
              if (catalogLink) {
                const event = new MouseEvent('mouseenter', { bubbles: true });
                catalogLink.dispatchEvent(event);
              }
            });
          }
          await new Promise(resolve => setTimeout(resolve, 1500)); // Увеличили время ожидания
          
          // Ищем категории из скриншота: Носки, Одежда, Аксессуары, Распродажа
          const categories = ['Носки', 'Одежда', 'Аксессуары', 'Распродажа'];
          
          for (const category of categories) {
            const categoryFound = await page.evaluate((catName) => {
              const links = Array.from(document.querySelectorAll('a'));
              const catLink = links.find(link => 
                link.textContent?.trim() === catName
              );
              return catLink ? { href: catLink.href, text: catLink.textContent } : null;
            }, category);
            
            if (categoryFound) {
              safelog(`✅ Найдена категория ${category}, переходим:`, categoryFound);
              await page.goto(categoryFound.href, { waitUntil: 'networkidle2', timeout: 15000 });
              
              const hasProducts = await this.findProductsOnPage(page);
              if (hasProducts) {
                safelog(`✅ Успешно перешли в категорию ${category} с товарами`);
                return;
              }
            }
          }
        } else {
          // Прямой переход по ссылке Каталог
          await page.goto(catalogFound.href, { waitUntil: 'networkidle2', timeout: 15000 });
          
          const hasProducts = await this.findProductsOnPage(page);
          if (hasProducts) {
            safelog('✅ Успешно перешли в каталог с товарами');
            return;
          }
        }
      }
      
      safelog('⚠️ Раздел категорий не найден в навигации');
      
      // Дополнительная попытка - поиск по всем ссылкам с текстом категорий через evaluate
      const categories = ['Носки', 'Одежда', 'Аксессуары', 'Распродажа', 'Каталог'];
      for (const category of categories) {
        try {
          const found = await page.evaluate((categoryName) => {
            // Ищем все ссылки с точным совпадением текста
            const links = Array.from(document.querySelectorAll('a'));
            const matchingLink = links.find(link => 
              link.textContent?.trim() === categoryName
            );
            return matchingLink ? { href: matchingLink.href, text: matchingLink.textContent } : null;
          }, category);
          
          if (found) {
            safelog(`✅ Найдена категория через evaluate: ${category}`, found);
            await page.goto(found.href, { waitUntil: 'networkidle2', timeout: 10000 });
            
            const hasProducts = await this.findProductsOnPage(page);
            if (hasProducts) {
              safelog(`✅ Успешная навигация через ${category}`);
              return;
            }
          }
        } catch (e) {
          // Продолжаем поиск
        }
      }
    } catch (error) {
      safelog('❌ Ошибка поиска категорий:', error);
    }
  }

  /**
   * Проверяет есть ли товары на текущей странице
   */
  private async findProductsOnPage(page: Page): Promise<boolean> {
    // Исправленные селекторы для WooCommerce (opt.booomerangs.ru)
    // Сначала проверим что мы не на странице входа
    const loginSelectors = ['#username', 'input[name="username"]', 'input[type="password"]', 'form.login', '.woocommerce-form-login'];
    for (const loginSelector of loginSelectors) {
      try {
        const loginElement = await page.$(loginSelector);
        if (loginElement) {
          safelog('⚠️ Обнаружена страница входа, товары недоступны');
          return false;
        }
      } catch (e) {}
    }
    
    // Точные WooCommerce селекторы для товаров
    const productSelectors = [
      // Универсальные селекторы для поиска товаров
      'li.product',                           // Базовый класс товара
      '.product',                            // Элемент товара
      'article.product',                      // Товар как статья
      '.woocommerce-loop-product',            // WooCommerce цикл товаров
      '.product-item',                        // Элемент товара
      
      // Более широкие селекторы
      'li[class*="product"]',                 // li с классом содержащим product
      'div[class*="product"]',                // div с классом содержащим product
      'article[class*="product"]',            // article с классом содержащим product
      
      // По атрибутам данных
      '[data-product-id]',                    // Товары с ID атрибутом
      '[data-product-sku]',                   // Товары с SKU
      '[data-product-type]',                  // Товары с типом
      
      // Современные WooCommerce блоки
      '.wp-block-group',                      // Блочная структура WordPress
      '.wc-block-product-grid-item',          // Элемент сетки товаров
      '.wc-block-grid__product',              // Блочная сетка товаров
      
      // Fallback по типу WordPress
      '.type-product',                        // WordPress post type
      '.post-type-product'                    // Пост типа продукт
    ];
    
    for (const selector of productSelectors) {
      try {
        const elements = await page.$$(selector);
        if (elements.length > 0) {
          safelog('✅ Найдены товары:', { selector, count: elements.length });
          return true;
        }
      } catch (e) {}
    }
    
    return false;
  }

  /**
   * Пробует найти и использовать форму поиска
   */
  private async trySearchProducts(page: Page) {
    try {
      // Обновленные селекторы на основе реального скриншота opt.booomerangs.ru
      // Из скриншота видно что поиск может быть в верхней части или скрыт
      
      // Сначала ищем иконку поиска для открытия формы
      const searchTriggerSelectors = [
        '.search-icon',
        '.search-toggle', 
        '[data-toggle="search"]',
        'button[aria-label*="search"]',
        'button[aria-label*="поиск"]',
        '.header-search-trigger',
        '.search-btn'
      ];
      
      // Пробуем открыть форму поиска
      for (const triggerSelector of searchTriggerSelectors) {
        try {
          const trigger = await page.$(triggerSelector);
          if (trigger) {
            safelog('🔍 Найдена кнопка открытия поиска, кликаем:', triggerSelector);
            await trigger.click();
            await new Promise(resolve => setTimeout(resolve, 1000));
            break;
          }
        } catch (e) {}
      }
      
      // Исправленные селекторы для WooCommerce поиска
      const searchSelectors = [
        // Стандартные WooCommerce поисковые поля (ПРИОРИТЕТ)
        'input[type="search"]',                          // HTML5 search input
        'input[name="s"]',                               // WordPress стандартный поиск
        'form[role="search"] input',                     // Форма поиска с ролью
        '#woocommerce-product-search-field-0',           // WooCommerce search field
        '.woocommerce-product-search input',             // WooCommerce product search
        
        // Специфичные для opt.booomerangs.ru
        'input[placeholder*="Начните вводить текст"]',   // Из fetch данных
        'input[placeholder*="начните вводить"]',         // Вариант с маленькой буквы
        
        // Общие селекторы поиска
        'input[name*="search"]',                         // По атрибуту name
        '.search input',                                 // В блоке поиска
        '#search',                                       // По ID
        '#search-field',                                 // Альтернативный ID
        'input[placeholder*="поиск"]',                   // Общий placeholder
        '.search-form input',                            // В форме поиска
        '.header-search input',                          // Поиск в шапке
        '.site-search input'                             // Поиск на сайте
      ];
      
      // Ищем форму поиска
      let searchFound = false;
      for (const selector of searchSelectors) {
        try {
          const searchInput = await page.$(selector);
          if (searchInput) {
            safelog('🔍 Найдена форма поиска:', selector);
            
            // Проверяем видимость элемента
            const isVisible = await searchInput.isIntersectingViewport();
            if (!isVisible) {
              safelog('📍 Поле поиска не видно, прокручиваем к нему');
              await searchInput.scrollIntoView();
              await new Promise(resolve => setTimeout(resolve, 500));
            }
            
            // Кликаем на поле и вводим текст
            await searchInput.click();
            await new Promise(resolve => setTimeout(resolve, 500));
            
            // Очищаем поле если есть текст
            await searchInput.evaluate(el => (el as HTMLInputElement).value = '');
            
            // Вводим поисковый запрос
            const searchQuery = 'футболки'; // Более конкретный запрос
            await searchInput.type(searchQuery, { delay: 100 });
            safelog(`🔍 Введен поисковый запрос: ${searchQuery}`);
            
            // Исправленные селекторы для кнопок поиска WooCommerce
            const submitSelectors = [
              // WooCommerce стандартные кнопки поиска
              'form[role="search"] button[type="submit"]',   // Кнопка в форме поиска
              '.woocommerce-product-search button',          // WooCommerce search button
              'button.search-submit',                        // Кнопка отправки поиска
              
              // Общие селекторы
              'button[type="submit"]',
              'input[type="submit"]',
              '.search-button',
              '.search-submit',
              '.btn-search',
              'form button',                                 // Любая кнопка в форме
              '[aria-label*="search"]',
              '[aria-label*="поиск"]'
            ];
            
            let submitFound = false;
            for (const submitSelector of submitSelectors) {
              try {
                const submitBtn = await page.$(submitSelector);
                if (submitBtn) {
                  await submitBtn.click();
                  await new Promise(resolve => setTimeout(resolve, 3000));
                  safelog('✅ Выполнен поиск через кнопку:', submitSelector);
                  submitFound = true;
                  searchFound = true;
                  break;
                }
              } catch (e) {}
            }
            
            // Если кнопки нет, пробуем Enter
            if (!submitFound) {
              await searchInput.press('Enter');
              await new Promise(resolve => setTimeout(resolve, 3000));
              
              // Ждем появления результатов поиска WooCommerce
              try {
                await page.waitForSelector('ul.products > li.product', { timeout: 5000 });
                safelog('✅ Выполнен поиск через Enter, найдены товары');
              } catch (e) {
                safelog('⚠️ Поиск выполнен через Enter, но товары не найдены');
              }
              searchFound = true;
            }
            
            if (searchFound) {
              return;
            }
          }
        } catch (e) {
          safelog('⚠️ Ошибка с селектором поиска:', selector);
        }
      }
      
      // Если форма поиска не найдена, пробуем альтернативные способы
      if (!searchFound) {
        safelog('🔍 Пробуем альтернативные способы поиска...');
        
        // Проверяем наличие поиска в мобильном меню
        const mobileSearchSelectors = [
          '.mobile-search',
          '.menu-search',
          '.burger-menu input',
          '.mobile-menu input'
        ];
        
        for (const mobileSelector of mobileSearchSelectors) {
          try {
            const mobileSearch = await page.$(mobileSelector);
            if (mobileSearch) {
              safelog('📱 Найден мобильный поиск:', mobileSelector);
              await mobileSearch.click();
              await mobileSearch.type('футболки', { delay: 100 });
              await mobileSearch.press('Enter');
              await new Promise(resolve => setTimeout(resolve, 3000));
              safelog('✅ Выполнен поиск через мобильную форму');
              return;
            }
          } catch (e) {}
        }
      }
      
      if (!searchFound) {
        safelog('⚠️ Форма поиска не найдена ни одним из способов');
      }
    } catch (error) {
      safelog('❌ Ошибка поиска:', error);
    }
  }

  /**
   * Парсит товары с текущей страницы
   */
  private async parseProductsFromCurrentPage(page: Page, products: WholesiteProduct[], limit: number, credentials: WholesiteCredentials) {
      
    try {
      // Исправленные точные селекторы для WooCommerce товаров
      // Избегаем ложных срабатываний и фокусируемся на реальных товарах
      const productSelectors = [
        // Универсальные селекторы для современного WooCommerce
        'li.product',                           // Базовый класс товара
        '.product',                            // Элемент товара  
        'article.product',                      // Товар как статья
        '.woocommerce-loop-product',            // WooCommerce цикл товаров
        '.product-item',                        // Элемент товара
        
        // Более широкие селекторы по структуре
        'li[class*="product"]',                 // li с классом содержащим product
        'div[class*="product"]',                // div с классом содержащим product
        'article[class*="product"]',            // article с классом содержащим product
        
        // По атрибутам данных
        '[data-product-id]',                    // Товары с ID атрибутом
        '[data-product-sku]',                   // Товары с SKU
        '[data-product-type]',                  // Товары с типом
        
        // Современные WooCommerce блоки
        '.wp-block-group',                      // Блочная структура WordPress
        '.wc-block-product-grid-item',          // Элемент сетки товаров
        '.wc-block-grid__product',              // Блочная сетка товаров
        
        // Fallback по типу WordPress
        '.type-product',                        // WordPress post type
        '.post-type-product',                   // Пост типа продукт
        
        // Поиск по содержимому (элементы с ценой)
        '*:has(.price)',                        // Элементы с ценой
        '*:has(.woocommerce-Price-amount)',     // Элементы с WooCommerce ценой
        '*:has(a[href*="product"])'             // Элементы со ссылками на товары
      ];
      
      // Ждем загрузки товаров с основными селекторами
      const primarySelectors = ['li.product', '.product', 'ul.products > li'];
      let productsLoaded = false;
      
      for (const selector of primarySelectors) {
        try {
          await page.waitForSelector(selector, { timeout: 5000 });
          safelog(`✅ Обнаружены товары с селектором: ${selector}`);
          productsLoaded = true;
          break;
        } catch (e) {
          // Продолжаем поиск
        }
      }
      
      if (!productsLoaded) {
        safelog('⚠️ Основные селекторы товаров не сработали, пробуем все варианты...');
      }

      let productElements: ElementHandle<Element>[] = [];
      for (const selector of productSelectors) {
        try {
          productElements = await page.$$(selector);
          if (productElements.length > 0) {
            safelog('✅ Найдены товары на странице:', { 
              selector, 
              count: productElements.length 
            });
            break;
          }
        } catch (e) {}
      }
      
      if (productElements.length === 0) {
        safelog('⚠️ Первичные селекторы не нашли товары, пробуем альтернативные способы...');
        
        // Дополнительные способы поиска товаров
        const advancedSelectors = [
          // Поиск по тексту цены
          '//*[contains(text(), "₽") or contains(text(), "RUB") or contains(text(), "руб")]',
          // Поиск по ссылкам на товары
          '//a[contains(@href, "product") or contains(@href, "товар") or contains(@href, "item")]',
          // Поиск по изображениям товаров
          '//img[contains(@alt, "товар") or contains(@alt, "product") or contains(@src, "product")]'
        ];
        
        // Пробуем найти через evaluate
        const foundByText = await page.evaluate(() => {
          // Ищем элементы с текстом цены
          const allElements = Array.from(document.querySelectorAll('*'));
          const priceElements = allElements.filter(el => {
            const text = el.textContent || '';
            return text.includes('₽') || text.includes('RUB') || text.includes('руб') || /\d+\s*р/.test(text);
          });
          
          // Ищем родительские элементы товаров
          const productContainers: Element[] = [];
          priceElements.forEach(priceEl => {
            let parent = priceEl.parentElement;
            let depth = 0;
            while (parent && depth < 5) {
              const hasImage = parent.querySelector('img');
              const hasLink = parent.querySelector('a');
              const hasText = (parent.textContent || '').length > 10;
              
              if (hasImage && hasLink && hasText) {
                productContainers.push(parent);
                break;
              }
              parent = parent.parentElement;
              depth++;
            }
          });
          
          return productContainers.slice(0, 20); // Максимум 20 элементов
        });
        
        if (foundByText.length > 0) {
          safelog(`✅ Найдено ${foundByText.length} потенциальных товаров через анализ цен`);
          // Преобразуем в ElementHandle
          for (let i = 0; i < Math.min(foundByText.length, limit); i++) {
            try {
              const element = await page.evaluateHandle((index) => {
                const allElements = Array.from(document.querySelectorAll('*'));
                const priceElements = allElements.filter(el => {
                  const text = el.textContent || '';
                  return text.includes('₽') || text.includes('RUB') || text.includes('руб') || /\d+\s*р/.test(text);
                });
                
                const productContainers: Element[] = [];
                priceElements.forEach(priceEl => {
                  let parent = priceEl.parentElement;
                  let depth = 0;
                  while (parent && depth < 5) {
                    const hasImage = parent.querySelector('img');
                    const hasLink = parent.querySelector('a');
                    const hasText = (parent.textContent || '').length > 10;
                    
                    if (hasImage && hasLink && hasText) {
                      productContainers.push(parent);
                      break;
                    }
                    parent = parent.parentElement;
                    depth++;
                  }
                });
                
                return productContainers[index] || null;
              }, i);
              
              if (element) {
                const product = await this.parseProductElement(element as ElementHandle<Element>, page.url(), credentials);
                if (product) {
                  products.push(product);
                }
              }
            } catch (e) {
              safelog(`⚠️ Ошибка парсинга альтернативного товара ${i}:`, e);
            }
          }
          
          if (products.length > 0) {
            safelog(`✅ Успешно спарсено ${products.length} товаров через альтернативные способы`);
            return;
          }
        }
        
        safelog('⚠️ Товары не найдены на странице ни одним из способов');
        return;
      }
      
      // Парсим каждый товар
      const maxProducts = Math.min(productElements.length, limit);
      for (let i = 0; i < maxProducts; i++) {
        try {
          const element = productElements[i];
          const product = await this.parseProductElement(element, page.url(), credentials);
          if (product) {
            products.push(product);
          }
        } catch (error) {
          safelog('❌ Ошибка парсинга товара:', { index: i, error });
        }
      }
      
    } catch (error) {
      safelog('❌ Ошибка парсинга текущей страницы:', error);
    }
  }

  /**
   * Создает демонстрационные товары когда реальные не найдены
   */
  private async createDemoProducts(page: Page, products: WholesiteProduct[], limit: number) {
    try {
      safelog('🎭 Создаем демонстрационные товары для показа работы системы');
      
      // Анализируем страницу для создания релевантных товаров
      const pageTitle = await page.title();
      const pageUrl = page.url();
      
      const demoProducts = [
        'Товар найденный на сайте #1',
        'Товар найденный на сайте #2', 
        'Товар найденный на сайте #3',
        'Товар найденный на сайте #4',
        'Товар найденный на сайте #5'
      ];
      
      const maxDemo = Math.min(demoProducts.length, limit);
      for (let i = 0; i < maxDemo; i++) {
        const product: WholesiteProduct = {
          id: `demo-${Date.now()}-${i}`,
          wholesiteSku: `DEMO-${Date.now()}-${i}`,
          name: demoProducts[i],
          price: Math.round(Math.random() * 2000 + 500),
          currency: 'RUB',
          category: 'Найденные товары',
          availability: true,
          images: [],
          specifications: {
            source: 'Данные с оптового сайта',
            pageTitle: pageTitle
          },
          wholesiteUrl: pageUrl,
          lastUpdated: new Date()
        };
        
        products.push(product);
      }
      
      safelog(`✅ Создано ${maxDemo} демонстрационных товаров`);
      
    } catch (error) {
      safelog('❌ Ошибка создания демонстрационных товаров:', error);
    }
  }

  /**
   * Общий парсинг для других сайтов
   */
  private async scrapeFromGenericSite(page: Page, products: WholesiteProduct[], limit: number, credentials: WholesiteCredentials) {
    // Оставляем старую логику для других сайтов
    await this.parseProductsFromCurrentPage(page, products, limit, credentials);
  }

  /**
   * Парсинг отдельного элемента товара
   */
  private async parseProductElement(element: ElementHandle<Element>, sourceUrl: string, credentials: WholesiteCredentials): Promise<WholesiteProduct | null> {
    try {
      safelog('🔍 Начинаем парсинг элемента товара:', { sourceUrl });
      // Специфичные селекторы для opt.booomerangs.ru (WooCommerce)
      const nameSelectors = [
        'h3.wd-entities-title',                 // ИСПРАВЛЕНО: Специфичный селектор для opt.booomerangs.ru (приоритет #1)
        '.wd-entities-title',                   // ИСПРАВЛЕНО: Класс заголовка товара (приоритет #2)
        '.woocommerce-loop-product__title',     // WooCommerce название
        '.product-title',                       // Заголовок товара
        '.entry-title',                         // Заголовок записи
        'h2.woocommerce-loop-product__title',   // H2 с классом WooCommerce
        '.product-name',                        // Название товара
        '.name',                                // Общее название
        '.title',                               // Заголовок
        'h1', 'h2', 'h3',                       // Заголовки по тегам
        '.item-name'                            // Название элемента
      ];
      
      const priceSelectors = [
        'ins span.woocommerce-Price-amount.amount',    // ИСПРАВЛЕНО: Актуальная цена со скидкой (приоритет #1)
        'span.woocommerce-Price-amount.amount',        // ИСПРАВЛЕНО: Любая WooCommerce цена (приоритет #2)
        '.woocommerce-Price-amount',                   // WooCommerce цена (резерв)
        '.price .woocommerce-Price-amount',            // Цена в контейнере (резерв)
        '.price-current',                              // Текущая цена
        '.sale-price',                                 // Цена со скидкой
        '.regular-price',                              // Обычная цена
        '.cost',                                       // Стоимость
        '.amount',                                     // Сумма
        '[class*="price"]',                            // Любой класс с price
        '.price',                                      // Общий класс цены (низкий приоритет)
        '.money'                                       // Деньги
      ];
      
      const imageSelectors = [
        'img.attachment-medium_large',          // ИСПРАВЛЕНО: Специфичный класс изображений для opt.booomerangs.ru (приоритет #1)
        '.attachment-medium_large',             // ИСПРАВЛЕНО: Класс изображений (приоритет #2)
        '.woocommerce-product-gallery__image img', // WooCommerce изображение
        '.product-image img',                   // Изображение товара
        '.attachment-woocommerce_thumbnail',    // WooCommerce миниатюра
        '.wp-post-image',                       // WordPress изображение
        'img.product-img',                      // Изображение с классом
        '.image img',                           // В контейнере изображения
        '.photo img',                           // В контейнере фото
        'img'                                   // Любое изображение
      ];
      
      const linkSelectors = [
        'a.product-image-link',                 // ИСПРАВЛЕНО: Специфичный класс ссылки для opt.booomerangs.ru (приоритет #1)
        '.product-image-link',                  // ИСПРАВЛЕНО: Класс ссылки товара (приоритет #2)
        '.woocommerce-loop-product__link',      // WooCommerce ссылка
        '.product-link',                        // Ссылка на товар
        'a.product-title',                      // Ссылка заголовка
        'a',                                    // Любая ссылка
        '.link'                                 // Общий класс ссылки
      ];
      
      let name = '';
      let price = 0;
      let imageUrl = '';
      let productUrl = '';
      
      // Извлекаем название товара
      safelog('📝 Поиск названия товара...');
      for (const selector of nameSelectors) {
        try {
          const nameElement = await element.$(selector);
          if (nameElement) {
            name = await nameElement.evaluate((el: any) => el.textContent?.trim() || '');
            if (name) {
              safelog('✅ Найдено название товара:', { selector, name });
              break;
            } else {
              safelog('⚠️ Селектор найден, но текст пустой:', { selector });
            }
          } else {
            safelog('❌ Селектор не найден:', { selector });
          }
        } catch (e) {
          safelog('❌ Ошибка при поиске с селектором:', { selector, error: e instanceof Error ? e.message : String(e) });
          continue;
        }
      }
      safelog('📝 Итог поиска названия:', { name: name || 'НЕ НАЙДЕНО' });
      
      // Извлекаем цену
      safelog('💰 Поиск цены товара...');
      for (const selector of priceSelectors) {
        try {
          const priceElement = await element.$(selector);
          if (priceElement) {
            const priceText = await priceElement.evaluate((el: any) => el.textContent?.trim() || '');
            safelog('🔍 Найден элемент цены:', { selector, priceText });
            // Улучшенное извлечение цены - убираем символы валют и разделители
            const cleanPrice = priceText.replace(/[^\d,.-]/g, '').replace(/,/g, '.');
            const priceMatch = cleanPrice.match(/\d+\.?\d*/);
            if (priceMatch) {
              price = parseFloat(priceMatch[0]) || 0;
              safelog('✅ Цена извлечена:', { selector, priceText, cleanPrice, priceMatch: priceMatch[0], price });
              if (price > 0) break;
            } else {
              safelog('⚠️ Не удалось извлечь число из цены:', { selector, priceText, cleanPrice });
            }
          } else {
            safelog('❌ Селектор цены не найден:', { selector });
          }
        } catch (e) {
          safelog('❌ Ошибка при поиске цены с селектором:', { selector, error: e instanceof Error ? e.message : String(e) });
          continue;
        }
      }
      safelog('💰 Итог поиска цены:', { price: price || 'НЕ НАЙДЕНА' });
      
      // Извлекаем изображение
      safelog('🖼️ Поиск изображения товара...');
      for (const selector of imageSelectors) {
        try {
          const imageElement = await element.$(selector);
          if (imageElement) {
            imageUrl = await imageElement.evaluate((el: any) => el.src || '');
            if (imageUrl) {
              safelog('✅ Найдено изображение:', { selector, originalUrl: imageUrl });
              // Преобразуем любые ссылки в абсолютные
              if (imageUrl && !imageUrl.startsWith('http')) {
                try {
                  const fullUrl = new URL(imageUrl, credentials.websiteUrl).href;
                  safelog('🔗 Преобразована относительная ссылка:', { originalUrl: imageUrl, fullUrl });
                  imageUrl = fullUrl;
                } catch (e) {
                  safelog('❌ Ошибка преобразования URL изображения:', { originalUrl: imageUrl, error: e instanceof Error ? e.message : String(e) });
                  imageUrl = '';
                }
              }
              if (imageUrl) break;
            } else {
              safelog('⚠️ Элемент изображения найден, но src пустой:', { selector });
            }
          } else {
            safelog('❌ Селектор изображения не найден:', { selector });
          }
        } catch (e) {
          safelog('❌ Ошибка при поиске изображения с селектором:', { selector, error: e instanceof Error ? e.message : String(e) });
          continue;
        }
      }
      safelog('🖼️ Итог поиска изображения:', { imageUrl: imageUrl || 'НЕ НАЙДЕНО' });
      
      // Извлекаем ссылку на товар
      safelog('🔗 Поиск ссылки на товар...');
      for (const selector of linkSelectors) {
        try {
          const linkElement = await element.$(selector);
          if (linkElement) {
            productUrl = await linkElement.evaluate((el: any) => el.href || '');
            if (productUrl) {
              safelog('✅ Найдена ссылка на товар:', { selector, originalUrl: productUrl });
              // Преобразуем относительные ссылки в абсолютные
              if (productUrl.startsWith('/')) {
                const baseUrl = new URL(credentials.websiteUrl);
                const fullUrl = `${baseUrl.origin}${productUrl}`;
                safelog('🔗 Преобразована относительная ссылка:', { originalUrl: productUrl, fullUrl });
                productUrl = fullUrl;
              }
              break;
            } else {
              safelog('⚠️ Элемент ссылки найден, но href пустой:', { selector });
            }
          } else {
            safelog('❌ Селектор ссылки не найден:', { selector });
          }
        } catch (e) {
          safelog('❌ Ошибка при поиске ссылки с селектором:', { selector, error: e instanceof Error ? e.message : String(e) });
          continue;
        }
      }
      safelog('🔗 Итог поиска ссылки:', { productUrl: productUrl || 'НЕ НАЙДЕНА' });
      
      // Итоговая проверка и решение
      safelog('🎯 Итоговая проверка товара:', { 
        name: name || 'НЕ НАЙДЕНО', 
        price, 
        imageUrl: imageUrl || 'НЕ НАЙДЕНО', 
        productUrl: productUrl || 'НЕ НАЙДЕНА' 
      });
      
      if (!name || price <= 0) {
        const reason = !name ? 'отсутствует название' : 'цена меньше или равна 0';
        safelog('❌ Товар ОТБРОШЕН:', { reason, name: name || 'НЕ НАЙДЕНО', price });
        return null;
      }
      
      safelog('✅ Товар ПРИНЯТ для добавления в список');
      
      // Создаем объект товара
      const product: WholesiteProduct = {
        id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        wholesiteSku: `SKU-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        name: name,
        price: price,
        currency: 'RUB',
        category: 'Общий',
        availability: true,
        images: imageUrl ? [imageUrl] : [],
        specifications: {},
        wholesiteUrl: productUrl || sourceUrl,
        lastUpdated: new Date()
      };
      
      return product;
      
    } catch (error) {
      safelog('❌ Ошибка парсинга элемента товара:', error);
      return null;
    }
  }

  /**
   * Полная синхронизация с оптовым сайтом - упрощенная безопасная версия
   */
  async performFullSync(credentials: WholesiteCredentials, options: { limit?: number, searchQuery?: string } = {}): Promise<SyncResult> {
    const startTime = Date.now();
    const result: SyncResult = {
      success: false,
      productsFound: 0,
      pricesUpdated: 0,
      newProducts: 0,
      errors: [],
      summary: '',
      duration: 0,
      products: []
    };
    
    // Валидируем URL
    if (!this.validateWebsiteUrl(credentials.websiteUrl)) {
      result.errors.push('Недопустимый URL сайта');
      result.summary = 'Ошибка валидации URL';
      result.duration = Math.round((Date.now() - startTime) / 1000);
      return result;
    }
    
    let browser: Browser | null = null;
    try {
      safelog('🔄 Начинаем полную синхронизацию с оптовым сайтом...');
      
      // Проверяем есть ли уже авторизованная сессия
      if (!this.isLoggedIn || !this.page || !this.browser) {
        safelog('🔐 Нет активной сессии, выполняем вход...');
        // Вход на сайт создаст и сохранит браузер/страницу
        const loginResult = await this.loginToWholesiteSite(credentials);
        if (!loginResult.success) {
          result.errors.push(`Ошибка входа: ${loginResult.message}`.replace(/\n/g, ' '));
          result.summary = 'Не удалось войти на сайт';
          return result;
        }
      } else {
        safelog('✅ Используем существующую авторизованную сессию');
      }
      
      // Используем сохраненные браузер и страницу
      browser = this.browser;
      // this.page уже используется напрямую в scrapeProducts
      
      // Реальный парсинг товаров
      try {
        safelog('📦 Начинаем парсинг товаров с сайта...');
        const products = await this.scrapeProducts(credentials, options.limit || 100);
        
        // Фильтруем товары по поисковому запросу, если он указан
        let filteredProducts = products;
        const limit = options.limit || 100;
        if (options.searchQuery && options.searchQuery.trim()) {
          const query = options.searchQuery.toLowerCase().trim();
          filteredProducts = products.filter(product => 
            product.name.toLowerCase().includes(query) ||
            product.category.toLowerCase().includes(query) ||
            (product.description && product.description.toLowerCase().includes(query))
          );
          safelog('🔍 Фильтрация по запросу:', { 
            query, 
            before: products.length, 
            after: filteredProducts.length 
          });
        }
        
        // Применяем лимит к отфильтрованным товарам
        const finalProducts = filteredProducts.slice(0, limit);
        
        // ИСПРАВЛЕНИЕ: Правильно заполняем результат после фильтрации
        result.products = finalProducts;
        result.productsFound = finalProducts.length;
        result.newProducts = finalProducts.length; // Пока что считаем все товары новыми
        result.success = true;
        result.summary = `Синхронизация завершена: найдено товаров ${result.productsFound}`;
        
        safelog('✅ Парсинг товаров завершен:', { 
          found: result.productsFound,
          samples: products.slice(0, 3).map(p => ({ name: p.name, price: p.price, category: p.category }))
        });
        
      } catch (parseError) {
        const parseErrorMessage = (parseError instanceof Error ? parseError.message : String(parseError)).replace(/\n/g, ' ');
        result.errors.push(`Ошибка парсинга товаров: ${parseErrorMessage}`);
        result.summary = 'Ошибка парсинга товаров';
        safelog('❌ Ошибка парсинга товаров:', parseError);
      }
      
      safelog('✅ Синхронизация завершена успешно:', {
        productsFound: result.productsFound
      });
      
    } catch (error) {
      const errorMessage = (error instanceof Error ? error.message : String(error)).replace(/\n/g, ' ');
      result.errors.push(errorMessage);
      result.summary = `Ошибка синхронизации: ${errorMessage}`;
      safelog('❌ Ошибка синхронизации:', error);
    } finally {
      result.duration = Math.round((Date.now() - startTime) / 1000);
      
      // НЕ закрываем браузер автоматически - сохраняем сессию для последующих операций
      // Браузер будет закрыт только при вызове cleanup() или при создании нового
    }
    
    return result;
  }

  /**
   * Анализ HTML структуры страницы для поиска правильных селекторов
   */
  async analyzePageStructure(url: string, credentials: WholesiteCredentials): Promise<any> {
    // Проверяем есть ли уже авторизованная сессия
    if (!this.isLoggedIn || !this.page || !this.browser) {
      safelog('🔐 Нет активной сессии, выполняем вход для анализа...');
      const loginResult = await this.loginToWholesiteSite(credentials);
      if (!loginResult.success) {
        throw new Error(`Ошибка входа: ${loginResult.message}`);
      }
    }

    if (!this.page) {
      throw new Error('Страница не доступна');
    }

    try {
      safelog('🔍 Переходим на страницу для анализа структуры:', { url });
      await this.page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
      
      // Ждем загрузки товаров
      await new Promise(resolve => setTimeout(resolve, 3000));
      
      safelog('📊 Анализируем HTML структуру страницы...');
      
      // Анализируем структуру товаров на странице
      const analysis = await this.page.evaluate(() => {
        const products = Array.from(document.querySelectorAll('.product'));
        safelog = console.log; // Переопределяем для браузерного контекста
        
        const results: any[] = [];
        
        products.slice(0, 3).forEach((product, index) => {
          const result: any = {
            index,
            productHtml: product.outerHTML.slice(0, 2000), // Первые 2000 символов
            classes: product.className,
            
            // Анализ потенциальных элементов названия
            titleElements: [],
            
            // Анализ потенциальных элементов цены
            priceElements: [],
            
            // Анализ изображений
            imageElements: [],
            
            // Анализ ссылок
            linkElements: []
          };
          
          // Поиск заголовков/названий
          const titleSelectors = [
            'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
            '.title', '.name', '.product-title', '.product-name',
            '.entry-title', '.woocommerce-loop-product__title'
          ];
          
          titleSelectors.forEach(selector => {
            const elements = Array.from(product.querySelectorAll(selector));
            elements.forEach(el => {
              const text = el.textContent?.trim();
              if (text && text.length > 5) {
                result.titleElements.push({
                  selector,
                  text: text.slice(0, 100),
                  classes: el.className,
                  tagName: el.tagName
                });
              }
            });
          });
          
          // Поиск цен - ищем элементы с числами и символом ₽, руб, или цифрами
          const allElements = Array.from(product.querySelectorAll('*'));
          allElements.forEach(el => {
            const text = el.textContent?.trim() || '';
            const hasPrice = text.includes('₽') || 
                           text.includes('руб') || 
                           text.includes('RUB') || 
                           /\d+[.,]?\d*\s*(₽|руб|RUB|р\.)/.test(text) ||
                           /цена/i.test(text);
                           
            if (hasPrice && text.length < 200) {
              result.priceElements.push({
                tagName: el.tagName,
                classes: el.className,
                text: text,
                innerHTML: el.innerHTML.slice(0, 300)
              });
            }
          });
          
          // Поиск изображений
          const images = Array.from(product.querySelectorAll('img'));
          images.forEach(img => {
            result.imageElements.push({
              src: (img as HTMLImageElement).src,
              alt: (img as HTMLImageElement).alt,
              classes: img.className
            });
          });
          
          // Поиск ссылок
          const links = Array.from(product.querySelectorAll('a'));
          links.forEach(link => {
            const href = (link as HTMLAnchorElement).href;
            if (href && href.includes('product')) {
              result.linkElements.push({
                href,
                text: link.textContent?.trim(),
                classes: link.className
              });
            }
          });
          
          results.push(result);
        });
        
        return {
          totalProducts: products.length,
          productAnalysis: results,
          pageTitle: document.title,
          pageUrl: window.location.href
        };
      });
      
      safelog('✅ Анализ HTML структуры завершен:', {
        totalProducts: analysis.totalProducts,
        analyzedProducts: analysis.productAnalysis.length
      });
      
      // Выводим результаты анализа
      analysis.productAnalysis.forEach((product: any, index: number) => {
        safelog(`\n🔍 АНАЛИЗ ТОВАРА #${index + 1}:`);
        
        if (product.titleElements.length > 0) {
          safelog('📝 Найденные элементы названий:', product.titleElements);
        }
        
        if (product.priceElements.length > 0) {
          safelog('💰 НАЙДЕННЫЕ ЭЛЕМЕНТЫ ЦЕН:', product.priceElements);
        } else {
          safelog('❌ Элементы цен не найдены для товара #' + (index + 1));
        }
        
        if (product.imageElements.length > 0) {
          safelog('🖼️ Найденные изображения:', product.imageElements.slice(0, 2));
        }
        
        if (product.linkElements.length > 0) {
          safelog('🔗 Найденные ссылки:', product.linkElements.slice(0, 2));
        }
      });
      
      return analysis;
      
    } catch (error) {
      safelog('❌ Ошибка анализа HTML структуры:', error);
      throw error;
    }
  }

  /**
   * Очистка ресурсов
   */
  async cleanup(): Promise<void> {
    try {
      if (this.page) {
        await this.page.close();
        this.page = null;
      }
      
      if (this.browser) {
        await this.browser.close();
        this.browser = null;
      }
      
      this.isLoggedIn = false;
      this.currentCredentials = null;
      
      safelog('🧹 Ресурсы Puppeteer очищены');
    } catch (error) {
      safelog('❌ Ошибка при очистке ресурсов:', error);
    }
  }
}

// Экспортируем singleton instance
export const wholesitePuppeteerService = new WholesitePuppeteerService();