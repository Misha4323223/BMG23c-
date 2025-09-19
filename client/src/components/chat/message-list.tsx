import { useEffect, useRef, useState } from "react";
import { MessageWithUser, User } from "@shared/schema";
import { Bot, FileText, Image, Video, Music, Download, Triangle, Send } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import MessageToTask from "../tasks/message-to-task";
import { useTasks } from "@/hooks/use-tasks";
import { ClickableVariants } from "./clickable-variants";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { isCommercialProposal, parseKP, extractKPText } from "@/lib/kp-parser";
import VkContactModal from "./vk-contact-modal";

// Пороговое значение уверенности для отображения кнопки КП
const KP_CONFIDENCE_THRESHOLD = 0.50;

// HELPER: Единая логика для вычисления ключей кэша (изоляция аккаунтов)
const getCacheUserKey = (chatType: string, currentUserId?: string, targetUserId?: string) => {
  if (chatType === "private") return targetUserId;
  if (chatType === "general") return undefined;
  return currentUserId; // design/wholesale - изолированы по currentUser
};

interface MessageListProps {
  messages: MessageWithUser[];
  currentUser: User | null;
  users: User[];
  chatType: "general" | "private" | "design" | "wholesale";
  isLoading: boolean;
  userId?: string;
}

export default function MessageList({ messages, currentUser, users, chatType, isLoading, userId }: MessageListProps) {
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const { createTask, isCreating } = useTasks();
  const [vectorizingImages, setVectorizingImages] = useState<Record<string, boolean>>({});
  const [vectorizedFiles, setVectorizedFiles] = useState<Record<string, {url: string, filename: string}>>({});
  const { toast } = useToast();
  const queryClient = useQueryClient();
  
  // КП модальное окно состояние
  const [isKpModalOpen, setIsKpModalOpen] = useState(false);
  const [selectedKpContact, setSelectedKpContact] = useState<number | null>(null);
  const [kpMessageText, setKpMessageText] = useState("");
  const [kpContactData, setKpContactData] = useState<any>(null);

  // Dynamic colors based on chat type
  const getChatColors = (chatType: "general" | "private" | "design" | "wholesale") => {
    switch (chatType) {
      case "general":
        return {
          primary: "green-500",
          light: "green-300", 
          dark: "green-900",
          text: "green-400",
          hover: "green-300",
          bg: "green-900/20"
        };
      case "private":
        return {
          primary: "red-500",
          light: "red-300",
          dark: "red-900", 
          text: "red-400",
          hover: "red-300",
          bg: "red-900/20"
        };
      case "design":
        return {
          primary: "purple-500",
          light: "purple-300",
          dark: "purple-900",
          text: "purple-400",
          hover: "purple-300",
          bg: "purple-900/20"
        };
      case "wholesale":
        return {
          primary: "orange-500",
          light: "orange-300",
          dark: "orange-900",
          text: "orange-400",
          hover: "orange-300",
          bg: "orange-900/20"
        };
      default:
        return {
          primary: "cyan-500",
          light: "cyan-300",
          dark: "cyan-900",
          text: "cyan-400",
          hover: "cyan-300",
          bg: "cyan-900/20"
        };
    }
  };

  const colors = getChatColors(chatType);
  
  // Функция для обработки клика "Отправить КП"
  const handleSendKP = (messageContent: string) => {
    const contactInfo = parseKP(messageContent);
    const kpText = extractKPText(messageContent);
    
    console.log('📤 Отправка КП:', { contactInfo, confidence: contactInfo.confidence });
    
    if (contactInfo.vkLinks && contactInfo.vkLinks.length > 0) {
      // Извлекаем ID или screen name из наиболее специфичной VK ссылки
      // Предпочитаем более длинные/специфичные ссылки (например, streetwear_sp вместо streetwear)
      const sortedVkLinks = contactInfo.vkLinks.sort((a, b) => b.length - a.length);
      const firstVkLink = sortedVkLinks[0];
      const vkIdMatch = firstVkLink.match(/vk\.com\/([a-zA-Z0-9_]+)/);
      
      if (vkIdMatch) {
        // Очищаем screen name от лишних символов, но сохраняем подчеркивания
        const vkIdentifier = vkIdMatch[1].replace(/[^\w_]/g, '');
        
        // Проверяем, является ли это числовым ID (например, id12345)
        const numericIdMatch = vkIdentifier.match(/^id(\d+)$/);
        
        if (numericIdMatch) {
          // Это числовой VK ID - можем сразу открыть модальное окно
          const vkUserId = parseInt(numericIdMatch[1], 10);
          
          // Подготавливаем текст сообщения
          const kpSubject = contactInfo.companyName 
            ? `Коммерческое предложение для ${contactInfo.companyName}`
            : 'Коммерческое предложение';
            
          const messageText = `${kpSubject}\n\n${kpText}`;
          
          // Открываем модальное окно с реальным VK ID
          setKpContactData(contactInfo);
          setKpMessageText(messageText);
          setSelectedKpContact(vkUserId);
          setIsKpModalOpen(true);
          
          toast({
            title: "📤 Подготовка отправки КП",
            description: `Найден контакт: ${contactInfo.companyName || 'Неизвестная компания'}. VK ID: ${vkUserId}`,
            duration: 3000,
          });
        } else {
          // Это screen name (например, durov) - резолвим через VK API
          console.log('🔍 Резолвинг VK screen name:', vkIdentifier);
          
          toast({
            title: "🔍 Резолвинг VK ссылки",
            description: `Преобразование @${vkIdentifier} в прямую ссылку...`,
            duration: 3000,
          });
          
          // Вызываем API для резолвинга screen name
          apiRequest('/api/vk/resolve', {
            method: 'POST',
            body: JSON.stringify({ screenName: vkIdentifier, userId: currentUser?.id })
          })
          .then(async (response) => {
            const result = await response.json() as { ok: boolean; id: number; type: string; screenName: string; message?: string };
            return result;
          })
          .then((result) => {
            console.log('✅ VK resolve result:', result);
            
            if (result.ok && (result.type === 'user' || result.type === 'group' || result.type === 'page')) {
              // Успешно резолвили VK объект - открываем модальное окно для всех типов
              const vkUserId = result.id;
              
              // Подготавливаем текст сообщения
              const kpSubject = contactInfo.companyName 
                ? `Коммерческое предложение для ${contactInfo.companyName}`
                : 'Коммерческое предложение';
                
              const messageText = `${kpSubject}\n\n${kpText}`;
              
              // Открываем модальное окно с резолвнутым VK ID
              setKpContactData(contactInfo);
              setKpMessageText(messageText);
              setSelectedKpContact(vkUserId);
              setIsKpModalOpen(true);
              
              const objectTypeText = result.type === 'user' ? 'пользователь' : result.type === 'group' ? 'группа' : 'страница';
              toast({
                title: "✅ Ссылка успешно преобразована",
                description: `@${vkIdentifier} → ${objectTypeText} ID: ${vkUserId}. Готов к отправке КП!`,
                duration: 4000,
              });
              
              console.log('✅ VK object resolved:', { 
                screenName: vkIdentifier, 
                type: result.type,
                id: result.id 
              });
            } else {
              // Неизвестная ошибка
              toast({
                title: "❌ Не удалось преобразовать ссылку",
                description: `@${vkIdentifier} не удалось преобразовать в прямую ссылку. Попросите клиента предоставить прямую ссылку вида vk.com/id12345`,
                variant: "destructive",
                duration: 6000,
              });
            }
          })
          .catch((error) => {
            console.error('❌ Error resolving VK screen name:', error);
            
            toast({
              title: "❌ Ошибка преобразования ссылки",
              description: `Не удалось преобразовать @${vkIdentifier}. Проверьте подключение к интернету или попросите клиента предоставить прямую ссылку.`,
              variant: "destructive",
              duration: 6000,
            });
          });
        }
      } else {
        toast({
          title: "❌ Ошибка парсинга VK ссылки",
          description: "Не удалось извлечь ID из VK ссылки",
          variant: "destructive",
          duration: 3000,
        });
      }
    } else if (contactInfo.emails && contactInfo.emails.length > 0) {
      // Если VK ссылки нет, но есть email - показываем заглушку
      toast({
        title: "📧 Email заглушка",
        description: "📧 Найден email адрес в КП, но отправка через email пока в разработке. Добавьте VK ссылку для отправки через ВКонтакте.",
        duration: 5000,
      });
      
      console.log('📧 КП с email (заглушка):', {
        companyName: contactInfo.companyName,
        emails: contactInfo.emails,
        note: 'Email отправка в разработке'
      });
    } else {
      toast({
        title: "📧 Контактные данные не найдены",
        description: "Для отправки КП нужна VK ссылка или email компании. Попросите AI добавить контактные данные в предложение.",
        duration: 5000,
      });
      
      console.log('📧 КП без контактов:', {
        companyName: contactInfo.companyName,
        hasPhones: contactInfo.phones && contactInfo.phones.length > 0,
        hasEmails: contactInfo.emails && contactInfo.emails.length > 0,
        confidence: contactInfo.confidence
      });
    }
  };
  
  // Статические классы для Tailwind CSS
  const getStaticColors = (chatType: string) => {
    switch (chatType) {
      case 'general':
        return {
          primary: 'green-500',
          text: 'green-400', 
          light: 'green-300',
          hover: 'green-200',
          bg: 'green-900/20',
          userText: 'text-white', // для обычных сообщений
          aiText: 'text-green-300' // для AI сообщений
        };
      case 'private':
        return {
          primary: 'red-500',
          text: 'red-400',
          light: 'red-300', 
          hover: 'red-200',
          bg: 'red-900/20',
          userText: 'text-white',
          aiText: 'text-red-300'
        };
      case 'design':
        return {
          primary: 'purple-500',
          text: 'purple-400',
          light: 'purple-300',
          hover: 'purple-200', 
          bg: 'purple-900/20',
          userText: 'text-white',
          aiText: 'text-purple-300'
        };
      case 'wholesale':
        return {
          primary: 'orange-500',
          text: 'orange-400',
          light: 'orange-300',
          hover: 'orange-200',
          bg: 'orange-900/20', 
          userText: 'text-white',
          aiText: 'text-orange-300'
        };
      default:
        return {
          primary: 'green-500',
          text: 'green-400',
          light: 'green-300',
          hover: 'green-200',
          bg: 'green-900/20',
          userText: 'text-white',
          aiText: 'text-green-300'
        };
    }
  };
  
  const staticColors = getStaticColors(chatType);

  // Функция для получения статических классов пользовательских сообщений
  const getUserMessageClasses = (chatType: string) => {
    switch (chatType) {
      case 'general':
        return 'bg-gradient-to-r from-green-500 to-green-400 text-black';
      case 'private':
        return 'bg-gradient-to-r from-red-500 to-red-400 text-black';
      case 'design':
        return 'bg-gradient-to-r from-purple-500 to-purple-400 text-black';
      case 'wholesale':
        return 'bg-gradient-to-r from-orange-500 to-orange-400 text-black';
      default:
        return 'bg-gradient-to-r from-green-500 to-green-400 text-black';
    }
  };

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const formatTime = (date: Date | string | null) => {
    if (!date) return "";
    const d = new Date(date);
    return d.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  };

  const getFileIcon = (mimetype: string) => {
    if (mimetype.startsWith('image/')) return <Image className="h-4 w-4" />;
    if (mimetype.startsWith('video/')) return <Video className="h-4 w-4" />;
    if (mimetype.startsWith('audio/')) return <Music className="h-4 w-4" />;
    return <FileText className="h-4 w-4" />;
  };

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const downloadImage = async (imageUrl: string, filename: string) => {
    try {
      const response = await fetch(imageUrl);
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Ошибка при скачивании изображения:', error);
    }
  };

  // Скачивание SVG файлов через fetch и blob для корректной обработки
  const downloadSVGDirect = async (svgUrl: string, filename: string) => {
    try {
      console.log('📁 Скачивание SVG файла:', svgUrl);
      const response = await fetch(svgUrl);
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      console.log('✅ SVG файл успешно скачан');
    } catch (error) {
      console.error('❌ Ошибка при скачивании SVG:', error);
    }
  };

  const vectorizeImage = async (imageUrl: string, filename: string) => {
    try {
      const imageKey = `${imageUrl}-${filename}`;
      setVectorizingImages(prev => ({ ...prev, [imageKey]: true }));

      console.log('🎨 Vectorizing image:', imageUrl);
      console.log('📡 Making API request to /api/vectorize with:', { imageUrl });

      const res = await apiRequest('/api/vectorize', {
        method: 'POST',
        body: JSON.stringify({ imageUrl: imageUrl })
      });
      
      console.log('📬 API response status:', res.status, res.statusText);
      console.log('📬 API response headers:', res.headers);
      
      const responseText = await res.text();
      console.log('📄 Raw response text:', responseText);
      
      const response = JSON.parse(responseText) as {
        success: boolean;
        vectorizedUrl: string;
        originalSize: number;
        vectorizedSize: number;
        compressionRatio: string;
      };

      if (response.success) {
        const svgFilename = filename.replace(/\.[^/.]+$/, '_vectorized.svg');
        
        console.log('🎯 Vectorization successful, saving state...');
        
        // Сохраняем информацию о векторизованном файле для кнопки скачивания
        setVectorizedFiles(prev => ({ 
          ...prev, 
          [imageKey]: { url: response.vectorizedUrl, filename: svgFilename } 
        }));
        
        console.log('💾 Vectorized files state updated:', { [imageKey]: { url: response.vectorizedUrl, filename: svgFilename } });
        
        // Убираем автоматическое создание сообщения в чате
        // await createVectorizedMessage(response.vectorizedUrl, svgFilename);
        
        const sizeKB = (response.vectorizedSize / 1024).toFixed(1);
        
        toast({
          title: "✅ Векторизация завершена!",
          description: `SVG файл готов к скачиванию (${sizeKB} KB). Экономия: ${response.compressionRatio}%`,
          duration: 5000,
        });
        
        console.log('✅ Vectorization successful!');
        console.log(`📊 Size: ${response.originalSize} → ${response.vectorizedSize} bytes`);
      }
    } catch (error) {
      console.error('❌ Vectorization error:', error);
      toast({
        title: "❌ Ошибка векторизации",
        description: "Попробуйте еще раз или обратитесь в поддержку",
        variant: "destructive",
        duration: 5000,
      });
    } finally {
      const imageKey = `${imageUrl}-${filename}`;
      setVectorizingImages(prev => ({ ...prev, [imageKey]: false }));
    }
  };

  const createVectorizedMessage = async (vectorizedUrl: string, svgFilename: string) => {
    try {
      await apiRequest('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          content: `🎨 Векторизованный файл готов: ${svgFilename}`,
          attachments: [vectorizedUrl],
          attachmentTypes: ['image/svg+xml'],
          attachmentNames: [svgFilename],
          isAI: true,
          chatType: chatType,
          privateChatUserId: userId
        })
      });
      
      // ИЗОЛЯЦИЯ КЭША: используем helper функцию для единообразного вычисления ключей
      const cacheUserId = getCacheUserKey(chatType, currentUser?.id, userId);
      await queryClient.invalidateQueries({
        queryKey: ["/api/messages", chatType, cacheUserId]
      });
      
      console.log('✅ Created vectorized message in chat and invalidated cache');
    } catch (error) {
      console.error('❌ Error creating vectorized message:', error);
    }
  };



  const renderAttachments = (message: MessageWithUser) => {
    if (!message.attachments || message.attachments.length === 0) return null;

    return (
      <div className="mt-3 space-y-2">
        {message.attachments.map((attachment, index) => {
          const mimetype = message.attachmentTypes?.[index] || '';
          const filename = message.attachmentNames?.[index] || 'Файл';
          
          if (mimetype.startsWith('image/')) {
            return (
              <div key={index} className="max-w-md sm:max-w-lg lg:max-w-4xl relative group">
                <img 
                  src={attachment} 
                  alt={filename}
                  className={`rounded-lg border border-${colors.primary}/30 max-w-full h-auto cursor-pointer hover:opacity-90 transition-opacity`}
                  onClick={() => window.open(attachment, '_blank')}
                />
                {/* Button overlay */}
                <div className="absolute bottom-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity flex gap-1">
                  {/* Vectorize button */}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      console.log('🖱️ VECTORIZE BUTTON CLICKED!', { attachment, filename });
                      vectorizeImage(attachment, filename);
                    }}
                    disabled={vectorizingImages[`${attachment}-${filename}`]}
                    className="h-8 w-8 p-0 bg-purple-900/70 hover:bg-purple-800/90 border border-purple-500/50 text-purple-300 hover:text-purple-100 disabled:opacity-50"
                    title="Векторизовать в SVG"
                    data-testid={`button-vectorize-image-${index}`}
                  >
                    {vectorizingImages[`${attachment}-${filename}`] ? (
                      <div className="animate-spin h-4 w-4 border-2 border-purple-300 border-t-transparent rounded-full" />
                    ) : (
                      <Triangle className="h-4 w-4" />
                    )}
                  </Button>
                  
                  {/* Download button */}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      downloadImage(attachment, filename);
                    }}
                    className={`h-8 w-8 p-0 bg-black/70 hover:bg-black/90 border border-${colors.primary}/50 text-${colors.light} hover:text-${colors.light}`}
                    title="Скачать изображение"
                    data-testid={`button-download-image-${index}`}
                  >
                    <Download className="h-4 w-4" />
                  </Button>
                </div>
                
                {/* Download SVG button - показывается только после векторизации */}
                {vectorizedFiles[`${attachment}-${filename}`] && (
                  <div className="mt-1 flex justify-start">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        const vectorized = vectorizedFiles[`${attachment}-${filename}`];
                        downloadSVGDirect(vectorized.url, vectorized.filename);
                      }}
                      className="w-auto px-2 py-1 bg-green-900/30 hover:bg-green-800/50 border-green-500/50 text-green-300 hover:text-green-100 text-xs h-6"
                      data-testid={`button-download-svg-${index}`}
                    >
                      <Download className="h-2 w-2 mr-1" />
                      Скачать SVG
                    </Button>
                  </div>
                )}
                
                <div className="flex items-center justify-between mt-1">
                  <p className={`text-xs text-${colors.text}`}>{filename}</p>
                </div>
              </div>
            );
          }

          if (mimetype.startsWith('video/')) {
            return (
              <div key={index} className="max-w-md sm:max-w-lg lg:max-w-4xl">
                <video 
                  controls 
                  className="rounded-lg border border-cyan-500/30 max-w-full h-auto"
                >
                  <source src={attachment} type={mimetype} />
                  Ваш браузер не поддерживает видео.
                </video>
                <p className={`text-xs text-${colors.text} mt-1`}>{filename}</p>
              </div>
            );
          }

          if (mimetype.startsWith('audio/')) {
            return (
              <div key={index} className="max-w-md sm:max-w-lg lg:max-w-4xl">
                <audio 
                  controls 
                  className="w-full"
                >
                  <source src={attachment} type={mimetype} />
                  Ваш браузер не поддерживает аудио.
                </audio>
                <p className={`text-xs text-${colors.text} mt-1`}>{filename}</p>
              </div>
            );
          }

          // Other file types
          return (
            <div key={index} className={`flex items-center gap-2 bg-${colors.bg} border border-${colors.primary}/30 rounded-lg px-3 py-2 max-w-md sm:max-w-lg lg:max-w-4xl`}>
              {getFileIcon(mimetype)}
              <div className="flex-1 min-w-0">
                <p className={`text-sm text-${colors.light} truncate`}>{filename}</p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => window.open(attachment, '_blank')}
                className={`h-6 w-6 p-0 text-${colors.text} hover:text-${colors.hover}`}
                title="Скачать файл"
              >
                <Download className="h-3 w-3" />
              </Button>
            </div>
          );
        })}
      </div>
    );
  };

  if (isLoading) {
    return (
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {[...Array(3)].map((_, i) => (
          <div key={i} className="flex items-start space-x-3">
            <Skeleton className="w-8 h-8 rounded-full" />
            <div className="flex-1">
              <Skeleton className="h-4 w-24 mb-2" />
              <Skeleton className="h-16 w-72 rounded-2xl" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  // Filter out duplicate messages to prevent React key warnings
  const uniqueMessages = messages.filter((message, index, array) => {
    // Keep only the first occurrence of each message ID
    return array.findIndex(m => m.id === message.id) === index;
  });

  return (
    <div className="flex-1 overflow-y-auto p-3 lg:p-4 space-y-3 lg:space-y-4 mobile-scroll" data-testid="message-list">
      {uniqueMessages.map((message, index) => {
        const isCurrentUserMessage = message.userId === currentUser?.id;
        const isAI = message.isAI;

        return (
          <div 
            key={`${message.id}-${index}`} 
            className="flex items-start space-x-2 lg:space-x-3 group"
            data-testid={`message-${message.id}`}
          >
            {/* Avatar */}
            {isAI ? (
              <div className={"w-8 h-8 lg:w-8 lg:h-8 bg-gradient-to-br from-" + colors.text + " to-" + colors.primary + " rounded-full flex items-center justify-center flex-shrink-0 neon-glow"}>
                <Bot className="text-black text-xs" />
              </div>
            ) : (
              <img
                src={
                  message.user?.avatar ||
                  `https://ui-avatars.com/api/?name=${encodeURIComponent(
                    message.user?.displayName || "User"
                  )}&size=32`
                }
                alt={message.user?.displayName || "User"}
                className="w-8 h-8 lg:w-8 lg:h-8 rounded-full flex-shrink-0"
                data-testid={`img-message-avatar-${message.id}`}
              />
            )}

            <div className="flex-1 min-w-0">
              {/* Header */}
              <div className="flex items-center justify-between mb-1 flex-wrap">
                <div className="flex items-center space-x-1 lg:space-x-2 flex-wrap">
                  {isAI ? (
                    <>
                      <span className={"text-sm font-medium text-" + colors.light} data-testid={`text-ai-name-${message.id}`}>
                        Booomerangs AI
                      </span>
                      <span className={"px-2 py-0.5 bg-" + colors.primary + "/80 text-black text-xs font-medium rounded-full hidden sm:inline"}>
                        {message.chatType === "private" ? "Личный ИИ" : "Командный ИИ"}
                      </span>
                    </>
                  ) : (
                    <>
                      <span 
                        className={"text-sm font-medium text-" + colors.light + " truncate"}
                        data-testid={`text-message-author-${message.id}`}
                      >
                        {message.user?.displayName || "Анонимный узел"}
                      </span>
                      {isCurrentUserMessage && (
                        <span className={"px-2 py-0.5 bg-" + colors.primary + "/80 text-black text-xs font-medium rounded-full"}>
                          Вы
                        </span>
                      )}
                    </>
                  )}
                  <span 
                    className={"text-xs text-" + colors.primary + " flex-shrink-0"}
                    data-testid={`text-message-time-${message.id}`}
                  >
                    {formatTime(message.timestamp)}
                  </span>
                </div>
                
                {/* Action Buttons */}
                {chatType === "general" && message.content && !isAI && (
                  <div className="flex items-center space-x-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <MessageToTask
                      message={message}
                      users={users}
                      currentUser={currentUser}
                      chatType={chatType}
                      onCreateTask={createTask}
                      isCreating={isCreating}
                    />
                  </div>
                )}
              </div>

              {/* Message Content */}
              <div className="space-y-2">
                {message.content && (
                  <div
                    className={`message-bubble rounded-2xl rounded-tl-sm px-3 lg:px-4 py-2 lg:py-3 max-w-md sm:max-w-lg lg:max-w-4xl ${
                      isAI
                        ? "holographic neon-glow"
                        : isCurrentUserMessage
                        ? getUserMessageClasses(chatType)
                        : "bg-gray-900/90 border border-gray-600/50"
                    }`}
                    data-testid={`text-message-content-${message.id}`}
                  >
                    <div className={`markdown-content ${
                      isCurrentUserMessage && !isAI 
                        ? "text-black font-medium" 
                        : isAI 
                        ? staticColors.aiText 
                        : staticColors.userText
                    }`}>
                      {isAI && chatType === "design" ? (
                        <ClickableVariants 
                          content={message.content}
                          messageId={message.id}
                          chatType={chatType}
                          currentUserId={currentUser?.id}
                        />
                      ) : (
                        <>
                          <ReactMarkdown 
                            remarkPlugins={[remarkGfm]}
                            components={{
                              h1: ({ children }) => <h1 className={`text-sm font-bold mb-2 ${staticColors.aiText}`}>{children}</h1>,
                              h2: ({ children }) => <h2 className={`text-xs font-bold mb-2 ${staticColors.aiText}`}>{children}</h2>,
                              h3: ({ children }) => <h3 className={`text-xs font-bold mb-1 ${staticColors.aiText}`}>{children}</h3>,
                              p: ({ children }) => <p className="mb-2 last:mb-0 text-xs">{children}</p>,
                              strong: ({ children }) => <strong className={`font-bold ${staticColors.aiText}`}>{children}</strong>,
                              ul: ({ children }) => <ul className="list-disc list-inside mb-2 space-y-1">{children}</ul>,
                              ol: ({ children }) => <ol className="list-decimal list-inside mb-2 space-y-1">{children}</ol>,
                              li: ({ children }) => <li className="text-xs">{children}</li>,
                              code: ({ children }) => <code className={`bg-gray-800 px-1 py-0.5 rounded ${staticColors.aiText} text-[10px]`}>{children}</code>,
                              pre: ({ children }) => <pre className={`bg-gray-800 p-2 rounded mb-2 text-[10px] overflow-x-auto`}>{children}</pre>,
                              blockquote: ({ children }) => <blockquote className={`border-l-2 border-${colors.primary} pl-3 italic ${staticColors.aiText}`}>{children}</blockquote>,
                              a: ({ href, children }) => <a href={href} className={`text-${colors.text} hover:text-${colors.hover} underline`} target="_blank" rel="noopener noreferrer">{children}</a>
                            }}
                          >
                            {message.content}
                          </ReactMarkdown>
                          
                          {/* Кнопка отправки КП для AI сообщений */}
                          {isCommercialProposal(message.content) && parseKP(message.content).confidence >= KP_CONFIDENCE_THRESHOLD && (
                            <div className="mt-3 flex justify-start">
                              <Button
                                onClick={() => handleSendKP(message.content)}
                                variant="outline" 
                                size="sm"
                                className="bg-orange-900/20 border-orange-500/50 text-orange-400 hover:bg-orange-500/10 hover:text-orange-300 text-xs h-7"
                                data-testid={`button-send-kp-${message.id}`}
                              >
                                <Send className="h-3 w-3 mr-1" />
                                📤 Отправить КП
                              </Button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
                
                {/* Attachments */}
                {renderAttachments(message)}
              </div>
            </div>
          </div>
        );
      })}
      <div ref={messagesEndRef} />
      
      {/* VK модальное окно для отправки КП */}
      <VkContactModal
        vkUserId={selectedKpContact}
        isOpen={isKpModalOpen}
        initialMessage={kpMessageText}
        onClose={() => {
          setIsKpModalOpen(false);
          setSelectedKpContact(null);
          setKpMessageText("");
          setKpContactData(null);
        }}
      />
    </div>
  );
}
