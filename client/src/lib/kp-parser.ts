import { ParsedContactInfo } from "@shared/schema";

/**
 * Парсит коммерческое предложение (КП) и извлекает контактную информацию
 * @param content Текст сообщения с КП
 * @returns ParsedContactInfo с извлеченными данными
 */
export function parseKP(content: string): ParsedContactInfo {
  const result: ParsedContactInfo = {
    companyName: undefined,
    vkLinks: [],
    phones: [],
    emails: [],
    addresses: [],
    websites: [],
    extractedFromText: content,
    confidence: 0
  };

  // Регулярные выражения для поиска контактных данных
  
  // 1. Название компании - ищем после "**Компания:**", "**Анализ**" или в первых строках
  const companyPatterns = [
    /\*\*Компания:\*\*\s*([^\n\*]+)/i,
    /\*\*Название:\*\*\s*([^\n\*]+)/i,
    /\*\*Анализ\s+компании\s+([^\n\*]+)\*\*/i,
    /компан[ия][\s:]*([А-Яа-яA-Za-z0-9\s"«»-]+)/i,
    /\*\*([А-Яа-я\s"«»-]+)\*\*.*магазин|бренд|компания/i
  ];

  for (const pattern of companyPatterns) {
    const match = content.match(pattern);
    if (match && match[1]?.trim()) {
      const companyCandidate = match[1].trim().replace(/[*"«»]/g, '');
      // Исключаем имя ИИ помощника как название компании
      if (!companyCandidate.toLowerCase().includes('booomerangs') || 
          !companyCandidate.toLowerCase().startsWith('я ')) {
        result.companyName = companyCandidate;
        break;
      }
    }
  }

  // 2. VK ссылки - ищем vk.com/... 
  const vkPattern = /https?:\/\/vk\.com\/[a-zA-Z0-9_]+(?:\/[a-zA-Z0-9_]*)?/gi;
  const vkMatches = content.match(vkPattern);
  if (vkMatches) {
    const uniqueVkLinks: string[] = [];
    vkMatches.forEach(link => {
      if (uniqueVkLinks.indexOf(link) === -1) {
        uniqueVkLinks.push(link);
      }
    });
    result.vkLinks = uniqueVkLinks;
  }

  // 3. Телефоны - различные форматы российских и международных номеров
  const phonePatterns = [
    /(\+7[\s\-]?\d{3}[\s\-]?\d{3}[\s\-]?\d{2}[\s\-]?\d{2})/g,
    /(8[\s\-]?\d{3}[\s\-]?\d{3}[\s\-]?\d{2}[\s\-]?\d{2})/g,
    /(\+\d{1,3}[\s\-]?\d{1,4}[\s\-]?\d{1,4}[\s\-]?\d{1,4}[\s\-]?\d{1,4})/g
  ];

  const phones: string[] = [];
  for (const pattern of phonePatterns) {
    const matches = content.match(pattern);
    if (matches) {
      matches.forEach(phone => {
        const trimmedPhone = phone.trim();
        if (phones.indexOf(trimmedPhone) === -1) {
          phones.push(trimmedPhone);
        }
      });
    }
  }
  result.phones = phones;

  // 4. Email адреса
  const emailPattern = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const emailMatches = content.match(emailPattern);
  if (emailMatches) {
    const uniqueEmails: string[] = [];
    emailMatches.forEach(email => {
      if (uniqueEmails.indexOf(email) === -1) {
        uniqueEmails.push(email);
      }
    });
    result.emails = uniqueEmails;
  }

  // 5. Адреса - ищем после ключевых слов
  const addressPatterns = [
    /(?:адрес|местоположение|расположен[ие]?|находится)[\s:]*([^\n.!?]{10,100})/gi,
    /[гр]\.\s*([А-Яа-я\s,\-0-9]+(?:ул\.|улица|пр\.|проспект|пер\.|переулок)[^\n.!?]{5,50})/gi,
    /((?:[А-Яа-я]+,?\s*){1,3}(?:ул\.|улица|пр\.|проспект|пер\.|переулок|д\.|дом)[^\n.!?]{5,50})/gi
  ];

  const addresses: string[] = [];
  for (const pattern of addressPatterns) {
    let match;
    const regex = new RegExp(pattern.source, pattern.flags);
    while ((match = regex.exec(content)) !== null) {
      if (match[1]?.trim() && match[1].length > 10) {
        const trimmedAddress = match[1].trim();
        if (addresses.indexOf(trimmedAddress) === -1) {
          addresses.push(trimmedAddress);
        }
      }
      if (regex.global === false) break; // Prevent infinite loop for non-global patterns
    }
  }
  result.addresses = addresses;

  // 6. Веб-сайты (исключая VK ссылки)
  const websitePattern = /https?:\/\/(?!vk\.com)[^\s\)]+/gi;
  const websiteMatches = content.match(websitePattern);
  if (websiteMatches) {
    const uniqueWebsites: string[] = [];
    websiteMatches.forEach(website => {
      if (uniqueWebsites.indexOf(website) === -1) {
        uniqueWebsites.push(website);
      }
    });
    result.websites = uniqueWebsites;
  }

  // Рассчитываем уверенность в результатах парсинга
  let confidenceScore = 0;
  if (result.companyName) confidenceScore += 0.3;
  if (result.vkLinks && result.vkLinks.length > 0) confidenceScore += 0.3;
  if (result.phones && result.phones.length > 0) confidenceScore += 0.2;
  if (result.emails && result.emails.length > 0) confidenceScore += 0.1;
  if (result.addresses && result.addresses.length > 0) confidenceScore += 0.1;
  if (result.websites && result.websites.length > 0) confidenceScore += 0.1;

  result.confidence = Math.min(confidenceScore, 1.0);

  return result;
}

/**
 * Определяет, является ли сообщение коммерческим предложением
 * @param content Текст сообщения
 * @returns true если это КП
 */
export function isCommercialProposal(content: string): boolean {
  const kpMarkers = [
    /💼\s*ИНДИВИДУАЛЬНОЕ\s+КП/i,
    /💼\s*КОММЕРЧЕСКОЕ\s+ПРЕДЛОЖЕНИЕ/i,
    /💼.*КП.*для/i,
    /коммерческое\s+предложение/i,
    /индивидуальное\s+кп/i,
    /персональное\s+предложение/i
  ];

  return kpMarkers.some(pattern => pattern.test(content));
}

/**
 * Извлекает основной текст КП без технической информации
 * @param content Полный текст сообщения
 * @returns Очищенный текст КП
 */
export function extractKPText(content: string): string {
  // Удаляем системную информацию и оставляем только КП
  const kpStartMarkers = [
    /💼\s*ИНДИВИДУАЛЬНОЕ\s+КП/i,
    /💼\s*КОММЕРЧЕСКОЕ\s+ПРЕДЛОЖЕНИЕ/i
  ];

  for (const marker of kpStartMarkers) {
    const match = content.search(marker);
    if (match !== -1) {
      return content.substring(match);
    }
  }

  return content;
}