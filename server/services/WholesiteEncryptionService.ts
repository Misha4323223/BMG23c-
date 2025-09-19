/**
 * WholesiteEncryptionService - Безопасное шифрование учетных данных для оптовых сайтов
 * Использует AES-256-GCM для защиты паролей и session cookies
 */
import crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';

// Проверяем наличие ключа шифрования
if (!process.env.WHOLESITE_ENCRYPTION_KEY) {
  throw new Error('WHOLESITE_ENCRYPTION_KEY environment variable is required for secure wholesale operations');
}

// Создаем надежный 32-байтовый ключ через SHA-256
const keyBuffer = crypto.createHash('sha256').update(process.env.WHOLESITE_ENCRYPTION_KEY).digest();

/**
 * Шифрование пароля с AES-256-GCM
 */
export function encryptPassword(text: string): string {
  try {
    const iv = crypto.randomBytes(12); // 12 bytes for GCM
    const cipher = crypto.createCipheriv(ALGORITHM, keyBuffer, iv);
    
    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    
    const authTag = cipher.getAuthTag();
    
    // Формат: iv:authTag:encryptedData
    return iv.toString('hex') + ':' + authTag.toString('hex') + ':' + encrypted;
  } catch (error) {
    safelog('❌ Error encrypting wholesale password:', { error: error instanceof Error ? error.message : String(error) });
    throw new Error('Failed to encrypt wholesale password');
  }
}

/**
 * Расшифровка пароля
 */
export function decryptPassword(encryptedPassword: string): string {
  try {
    const parts = encryptedPassword.split(':');
    
    if (parts.length === 3) {
      // Формат AES-256-GCM: iv:authTag:encryptedData
      const [ivHex, authTagHex, encryptedData] = parts;
      
      const iv = Buffer.from(ivHex, 'hex');
      const authTag = Buffer.from(authTagHex, 'hex');
      const decipher = crypto.createDecipheriv(ALGORITHM, keyBuffer, iv);
      
      decipher.setAuthTag(authTag);
      
      let decrypted = decipher.update(encryptedData, 'hex', 'utf8');
      decrypted += decipher.final('utf8');
      
      return decrypted;
    } else {
      throw new Error('Invalid encrypted password format');
    }
  } catch (error) {
    safelog('❌ Error decrypting wholesale password:', { error: error instanceof Error ? error.message : String(error) });
    throw new Error('Failed to decrypt wholesale password');
  }
}

/**
 * Шифрование session cookies с AES-256-GCM
 */
export function encryptSessionCookies(text: string): string {
  try {
    const iv = crypto.randomBytes(12); // 12 bytes for GCM
    const cipher = crypto.createCipheriv(ALGORITHM, keyBuffer, iv);
    
    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    
    const authTag = cipher.getAuthTag();
    
    // Формат: iv:authTag:encryptedData
    return iv.toString('hex') + ':' + authTag.toString('hex') + ':' + encrypted;
  } catch (error) {
    safelog('❌ Error encrypting session cookies:', { error: error instanceof Error ? error.message : String(error) });
    throw new Error('Failed to encrypt session cookies');
  }
}

/**
 * Расшифровка session cookies
 */
export function decryptSessionCookies(encryptedCookies: string): string {
  try {
    const parts = encryptedCookies.split(':');
    
    if (parts.length === 3) {
      // Формат AES-256-GCM: iv:authTag:encryptedData
      const [ivHex, authTagHex, encryptedData] = parts;
      
      const iv = Buffer.from(ivHex, 'hex');
      const authTag = Buffer.from(authTagHex, 'hex');
      const decipher = crypto.createDecipheriv(ALGORITHM, keyBuffer, iv);
      
      decipher.setAuthTag(authTag);
      
      let decrypted = decipher.update(encryptedData, 'hex', 'utf8');
      decrypted += decipher.final('utf8');
      
      return decrypted;
    } else {
      throw new Error('Invalid encrypted session cookies format');
    }
  } catch (error) {
    safelog('❌ Error decrypting session cookies:', { error: error instanceof Error ? error.message : String(error) });
    throw new Error('Failed to decrypt session cookies');
  }
}

/**
 * Проверка валидности зашифрованных данных
 */
export function isValidEncryptedData(encryptedData: string): boolean {
  try {
    const parts = encryptedData.split(':');
    return parts.length === 3 && 
           parts[0].length === 24 && // IV (12 bytes = 24 hex chars) for GCM
           parts[1].length === 32 && // AuthTag (16 bytes = 32 hex chars)
           parts[2].length > 0;      // Encrypted data
  } catch {
    return false;
  }
}

/**
 * Безопасное логирование - скрывает чувствительные данные
 */
export function safelog(message: string, data?: any): void {
  if (data && typeof data === 'object') {
    const safeData = { ...data };
    // Скрываем пароли и зашифрованные данные в логах
    if ('password' in safeData) safeData.password = '[ENCRYPTED]';
    if ('sessionCookies' in safeData) safeData.sessionCookies = '[ENCRYPTED]';
    if ('encryptedPassword' in safeData) safeData.encryptedPassword = '[ENCRYPTED]';
    if ('encryptedSessionCookies' in safeData) safeData.encryptedSessionCookies = '[ENCRYPTED]';
    
    console.log(message, safeData);
  } else {
    console.log(message, data);
  }
}