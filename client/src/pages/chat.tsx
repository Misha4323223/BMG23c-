import { useEffect, useState } from "react";
import { User, MessageWithUser } from "@shared/schema";
import Sidebar from "@/components/chat/sidebar";
import MessageList from "@/components/chat/message-list";
import MessageInput from "@/components/chat/message-input";
import UserRegistration from "@/components/user-registration";
import { useWebSocket } from "@/hooks/use-websocket";
import { useChat } from "@/hooks/use-chat";
import { useAuthQuery } from "@/hooks/use-auth";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Menu, Search, Video, Settings, Users, Bot, Trash2, Palette, Package, ChevronDown, ChevronUp } from "lucide-react";

// HELPER: Единая логика для вычисления ключей кэша (изоляция аккаунтов)
const getCacheUserKey = (chatType: string, currentUserId?: string, targetUserId?: string) => {
  if (chatType === "private") return targetUserId;
  if (chatType === "general") return undefined;
  return currentUserId; // design/wholesale - изолированы по currentUser
};

interface ChatProps {
  initialChatType?: "general" | "private" | "design" | "wholesale";
}

export default function Chat({ initialChatType = "general" }: ChatProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isAiActive, setIsAiActive] = useState(true);
  const [currentChatType, setCurrentChatType] = useState<"general" | "private" | "design" | "wholesale">(initialChatType);
  const [selectedTargetUserId, setSelectedTargetUserId] = useState<string | undefined>(undefined);
  const [vkCommandsOpen, setVkCommandsOpen] = useState(false);
  const [inputMessage, setInputMessage] = useState("");
  const queryClient = useQueryClient();
  
  // Получаем текущего пользователя из авторизации
  const { user: currentUser, isLoading: authLoading } = useAuthQuery();
  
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
  
  const colors = getChatColors(currentChatType);
  
  // ИСПРАВЛЕНИЕ ИЗОЛЯЦИИ: для private чатов передаем selectedTargetUserId 
  const { messages, users, sendMessage, isLoading } = useChat(currentChatType, selectedTargetUserId);
  const { isConnected, socket } = useWebSocket(currentUser?.id);

  // Пользователь теперь получается из авторизации
  // useEffect больше не нужен

  // Listen for WebSocket messages
  useEffect(() => {
    if (!socket) return;

    const handleMessage = (event: MessageEvent) => {
      try {
        const wsMessage = JSON.parse(event.data);
        
        switch (wsMessage.type) {
          case "message":
            // Invalidate and refetch messages when new message arrives
            // ИЗОЛЯЦИЯ КЭША: для private чатов используем target user из WebSocket сообщения
            const targetUserId = currentChatType === "private" ? wsMessage.data.privateChatUserId : selectedTargetUserId;
            const cacheUserId = getCacheUserKey(currentChatType, currentUser?.id, targetUserId);
            queryClient.invalidateQueries({ queryKey: ["/api/messages", currentChatType, cacheUserId] });
            break;
            
          case "message_update":
            // Handle streaming AI responses - update specific chat cache
            // ИЗОЛЯЦИЯ КЭША: для private чатов используем target user из WebSocket сообщения  
            const chatTypeForUpdate = currentChatType;
            const targetUserIdForUpdate = currentChatType === "private" ? wsMessage.data.privateChatUserId : selectedTargetUserId;
            const userIdForUpdate = getCacheUserKey(currentChatType, currentUser?.id, targetUserIdForUpdate);
            
            queryClient.setQueryData(["/api/messages", chatTypeForUpdate, userIdForUpdate], (oldMessages: MessageWithUser[] | undefined) => {
              if (!oldMessages) return oldMessages;
              
              const messageId = wsMessage.data.id;
              const existingMessageIndex = oldMessages.findIndex(msg => msg.id === messageId);
              
              if (existingMessageIndex >= 0) {
                // Update existing message
                const updatedMessages = [...oldMessages];
                updatedMessages[existingMessageIndex] = {
                  ...updatedMessages[existingMessageIndex],
                  content: wsMessage.data.content,
                  attachments: wsMessage.data.attachments || updatedMessages[existingMessageIndex].attachments,
                  attachmentTypes: wsMessage.data.attachmentTypes || updatedMessages[existingMessageIndex].attachmentTypes,
                  attachmentNames: wsMessage.data.attachmentNames || updatedMessages[existingMessageIndex].attachmentNames,
                };
                return updatedMessages;
              } else {
                // Add new streaming message with correct chat type
                const newMessage: MessageWithUser = {
                  id: messageId,
                  content: wsMessage.data.content,
                  userId: null,
                  isAI: true,
                  timestamp: new Date(),
                  isTyping: false,
                  chatType: chatTypeForUpdate,
                  privateChatUserId: userIdForUpdate || null,
                  attachments: wsMessage.data.attachments || null,
                  attachmentTypes: wsMessage.data.attachmentTypes || null,
                  attachmentNames: wsMessage.data.attachmentNames || null,
                  originalImageUrl: null,
                  editPrompt: null,
                  user: undefined
                };
                return [...oldMessages, newMessage];
              }
            });
            break;
            
          case "client_created":
            // Update client list when new client is created
            console.log("✅ New client created:", wsMessage.data);
            queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
            break;
            
          case "typing":
            // Handle typing indicators here if needed
            console.log("User typing:", wsMessage.data);
            break;
        }
      } catch (error) {
        console.error("Error parsing WebSocket message:", error);
      }
    };

    socket.addEventListener("message", handleMessage);
    return () => socket.removeEventListener("message", handleMessage);
  }, [socket, queryClient]);

  const onlineCount = users.filter(u => u.isOnline).length;

  // Function to clear chat history
  const clearChatHistory = async (chatType: "general" | "private" | "design" | "wholesale") => {
    try {
      // ИСПРАВЛЕНИЕ ИЗОЛЯЦИИ: для private чатов передаем selectedTargetUserId
      const userId = chatType === "private" ? selectedTargetUserId : undefined;
      await apiRequest("/api/clear-chat", {
        method: "DELETE",
        body: JSON.stringify({ chatType, userId: userId || null })
      });
      
      // Refresh messages after clearing  
      // ИЗОЛЯЦИЯ КЭША: для private чатов используем selectedTargetUserId
      const cacheUserId = getCacheUserKey(chatType, currentUser?.id, selectedTargetUserId);
      queryClient.invalidateQueries({ queryKey: ["/api/messages", chatType, cacheUserId] });
      
      console.log(`${chatType} chat history cleared`);
    } catch (error) {
      console.error("Failed to clear chat history:", error);
    }
  };

  // Функция для вставки VK-команды в поле ввода
  const insertVkCommand = (command: string) => {
    setInputMessage(command);
    setVkCommandsOpen(false); // Закрываем панель команд после выбора
  };

  // Show registration form if no current user
  if (!currentUser) {
    return (
      <UserRegistration 
        onUserCreated={(user) => {
          // Пользователь создан, обновляем данные авторизации
          queryClient.invalidateQueries({ queryKey: ["/api/users"] });
          queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
        }} 
      />
    );
  }

  return (
    <div className="flex h-screen bg-chat-bg cyberpunk-grid">
      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div 
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm lg:hidden" 
          onClick={() => setSidebarOpen(false)}
        />
      )}
      
      {/* Sidebar */}
      <div className={`
        fixed lg:relative z-50 lg:z-auto
        w-80 lg:w-80 max-w-[85vw] lg:max-w-none
        holographic border-r border-${colors.primary}/30 flex-shrink-0 
        ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'} 
        lg:translate-x-0 lg:flex flex-col
        transition-transform duration-300 ease-in-out
        h-full lg:h-auto
      `}>
        <Sidebar 
          users={users} 
          currentUser={currentUser} 
          onlineCount={onlineCount}
          isAiActive={isAiActive}
          onAiToggle={() => setIsAiActive(!isAiActive)}
          currentChatType={currentChatType}
          onClose={() => setSidebarOpen(false)}
        />
      </div>

      {/* Main Chat Area */}
      <div className="flex-1 flex flex-col">
        {/* Chat Header */}
        <div className={`holographic border-b border-${colors.primary}/30 p-3 lg:p-4`}>
          <div className="flex items-center justify-between mb-2 lg:mb-3">
            <div className="flex items-center space-x-2 lg:space-x-3 flex-1 min-w-0">
              <Button
                variant="ghost"
                size="sm"
                className={`lg:hidden text-${colors.text} hover:text-${colors.hover} hover:bg-${colors.bg} p-2 touch-manipulation`}
                onClick={() => setSidebarOpen(!sidebarOpen)}
                data-testid="button-toggle-sidebar"
              >
                <Menu className="h-6 w-6" />
              </Button>
              <h2 className="text-base lg:text-lg font-semibold neon-text truncate" data-testid="text-chat-title">
                BOOOMERANGS AI
              </h2>
              {currentChatType === "general" && (
                <span className={`hidden sm:inline px-2 py-1 bg-${colors.dark}/50 text-${colors.light} text-xs font-medium rounded-full border border-${colors.primary}/50`} data-testid="text-online-count">
                  {onlineCount} {onlineCount === 1 ? 'активный' : 'активных'}
                </span>
              )}
              {currentChatType === "private" && (
                <span className={`hidden sm:inline px-2 py-1 bg-${colors.dark}/50 text-${colors.light} text-xs font-medium rounded-full border border-${colors.primary}/50`} data-testid="text-private-indicator">
                  🤖 Приватный чат
                </span>
              )}
              {currentChatType === "design" && (
                <span className={`hidden sm:inline px-2 py-1 bg-${colors.dark}/50 text-${colors.light} text-xs font-medium rounded-full border border-${colors.primary}/50`} data-testid="text-design-indicator">
                  🎨 Арт-цех
                </span>
              )}
              {currentChatType === "wholesale" && (
                <span className={`hidden sm:inline px-2 py-1 bg-${colors.dark}/50 text-${colors.light} text-xs font-medium rounded-full border border-${colors.primary}/50`} data-testid="text-wholesale-indicator">
                  📦 Оптовый отдел
                </span>
              )}
            </div>
            <div className="hidden sm:flex items-center space-x-1 lg:space-x-2">
              <Button variant="ghost" size="sm" title="Сканирование данных" className={`text-${colors.text} hover:text-${colors.hover} hover:bg-${colors.bg} p-2 touch-manipulation`} data-testid="button-search">
                <Search className="h-5 w-5" />
              </Button>
              <Button variant="ghost" size="sm" title="Holo-связь" className={`text-${colors.text} hover:text-${colors.hover} hover:bg-${colors.bg} p-2 touch-manipulation`} data-testid="button-video">
                <Video className="h-5 w-5" />
              </Button>
              <Button variant="ghost" size="sm" title="Системные настройки" className={`text-${colors.text} hover:text-${colors.hover} hover:bg-${colors.bg} p-2 touch-manipulation`} data-testid="button-settings">
                <Settings className="h-5 w-5" />
              </Button>
            </div>
          </div>
          
          {/* Chat Type Tabs */}
          <div className="flex space-x-1 overflow-x-auto relative">
            <div className="flex items-center space-x-1 flex-shrink-0">
              <Button
                variant={currentChatType === "general" ? "default" : "ghost"}
                size="sm"
                onClick={() => setCurrentChatType("general")}
                className={`flex items-center space-x-1 lg:space-x-2 transition-colors touch-manipulation ${
                  currentChatType === "general" 
                    ? 'bg-green-500/20 text-green-300 border border-green-500/50' 
                    : 'text-green-400 hover:text-green-300 hover:bg-green-900/20'
                }`}
                data-testid="button-general-chat"
              >
                <Users className="h-4 w-4" />
                <span className="hidden sm:inline">Общий чат</span>
                <span className="sm:hidden">Общий</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => clearChatHistory("general")}
                className="text-gray-500 hover:text-red-400 hover:bg-red-900/20 p-2 touch-manipulation"
                title="Очистить историю общего чата"
                data-testid="button-clear-general-chat"
              >
                <Trash2 className="h-4 w-4 lg:h-3 lg:w-3" />
              </Button>
            </div>
            <div className="flex items-center space-x-1 flex-shrink-0">
              <Button
                variant={currentChatType === "private" ? "default" : "ghost"}
                size="sm"
                onClick={() => setCurrentChatType("private")}
                className={`flex items-center space-x-1 lg:space-x-2 transition-colors touch-manipulation ${
                  currentChatType === "private" 
                    ? 'bg-red-500/20 text-red-300 border border-red-500/50' 
                    : 'text-red-400 hover:text-red-300 hover:bg-red-900/20'
                }`}
                data-testid="button-private-chat"
              >
                <Bot className="h-4 w-4" />
                <span className="hidden sm:inline">AI Чат</span>
                <span className="sm:hidden">AI</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => clearChatHistory("private")}
                className="text-gray-500 hover:text-red-400 hover:bg-red-900/20 p-2 touch-manipulation"
                title="Очистить историю AI чата"
                data-testid="button-clear-private-chat"
              >
                <Trash2 className="h-4 w-4 lg:h-3 lg:w-3" />
              </Button>
            </div>
            <div className="flex items-center space-x-1 flex-shrink-0">
              <Button
                variant={currentChatType === "design" ? "default" : "ghost"}
                size="sm"
                onClick={() => setCurrentChatType("design")}
                className={`flex items-center space-x-1 lg:space-x-2 transition-colors touch-manipulation ${
                  currentChatType === "design" 
                    ? 'bg-purple-500/20 text-purple-300 border border-purple-500/50' 
                    : 'text-purple-400 hover:text-purple-300 hover:bg-purple-900/20'
                }`}
                data-testid="button-design-chat"
              >
                <Palette className="h-4 w-4" />
                <span className="hidden sm:inline">Арт-цех</span>
                <span className="sm:hidden">Арт</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => clearChatHistory("design")}
                className="text-gray-500 hover:text-red-400 hover:bg-red-900/20 p-2 touch-manipulation"
                title="Очистить историю Арт-цеха"
                data-testid="button-clear-design-chat"
              >
                <Trash2 className="h-4 w-4 lg:h-3 lg:w-3" />
              </Button>
            </div>
            <div className="flex flex-col items-center space-y-1 flex-shrink-0 relative">
              {/* VK Commands Header - Above Wholesale Tab */}
              <button
                onClick={() => setVkCommandsOpen(!vkCommandsOpen)}
                className="text-xs text-orange-400 hover:text-orange-300 transition-colors flex items-center space-x-1"
                data-testid="button-vk-commands-header"
              >
                <span>VK-команды</span>
                {vkCommandsOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              </button>
              
              {/* Wholesale Tab */}
              <div className="flex items-center space-x-1">
                <Button
                  variant={currentChatType === "wholesale" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setCurrentChatType("wholesale")}
                  className={`flex items-center space-x-1 lg:space-x-2 transition-colors touch-manipulation ${
                    currentChatType === "wholesale" 
                      ? 'bg-orange-500/20 text-orange-300 border border-orange-500/50' 
                      : 'text-orange-400 hover:text-orange-300 hover:bg-orange-900/20'
                  }`}
                  data-testid="button-wholesale-chat"
                >
                  <Package className="h-4 w-4" />
                  <span className="hidden sm:inline">Оптовый отдел</span>
                  <span className="sm:hidden">Опт</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => clearChatHistory("wholesale")}
                  className="text-gray-500 hover:text-red-400 hover:bg-red-900/20 p-2 touch-manipulation"
                  title="Очистить историю оптового отдела"
                  data-testid="button-clear-wholesale-chat"
                >
                  <Trash2 className="h-4 w-4 lg:h-3 lg:w-3" />
                </Button>
              </div>
              
              {/* VK Commands Panel - Fixed Position Dropdown */}
              {vkCommandsOpen && (
                <>
                  <div 
                    className="fixed inset-0 bg-black/30 backdrop-blur-sm z-[9998]"
                    onClick={() => setVkCommandsOpen(false)}
                  />
                  <div 
                    className="fixed top-16 right-4 z-[9999] w-[300px] max-w-[95vw] max-h-[70vh]"
                  >
                    <div 
                      className="bg-gray-800/95 border border-orange-500/40 rounded-xl shadow-2xl"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex justify-between items-center p-4 pb-3 border-b border-orange-500/20 sticky top-0 bg-gray-800/95 rounded-t-xl">
                        <h3 className="text-orange-400 text-sm font-semibold">VK Команды (18)</h3>
                        <button
                          onClick={() => setVkCommandsOpen(false)}
                          className="text-gray-400 hover:text-orange-400 transition-colors text-base w-6 h-6 flex items-center justify-center rounded hover:bg-gray-700/50"
                        >
                          ✕
                        </button>
                      </div>
                    
                    <div className="space-y-3 text-xs p-4 pt-3 max-h-[60vh] overflow-y-auto">
                      {/* Анализ групп */}
                      <div className="bg-gray-700/30 rounded-lg p-2">
                        <h4 className="text-orange-400 font-medium mb-1.5 text-xs">Анализ групп (7)</h4>
                        <div className="grid grid-cols-1 gap-0.5 text-orange-200">
                          <button 
                            onClick={() => insertVkCommand('/поиск_групп [запрос]')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-search-groups"
                          >
                            <code>/поиск_групп [запрос]</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('/сравнить_группы [группа1] | [группа2]')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-compare-groups"
                          >
                            <code>/сравнить_группы [группа1] | [группа2]</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('/найти_похожие [группа]')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-find-similar"
                          >
                            <code>/найти_похожие [группа]</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('/анализ_аудитории [группа]')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-analyze-audience"
                          >
                            <code>/анализ_аудитории [группа]</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('/анализ_под_ключ [группа]')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-analyze-turnkey"
                          >
                            <code>/анализ_под_ключ [группа]</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('/сравнить_цены [товар]')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-compare-prices"
                          >
                            <code>/сравнить_цены [товар]</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('/анализ_стены [группа]')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-analyze-wall"
                          >
                            <code>/анализ_стены [группа]</code>
                          </button>
                        </div>
                      </div>
                      
                      {/* Клиенты VK */}
                      <div className="bg-gray-700/30 rounded-lg p-2">
                        <h4 className="text-orange-400 font-medium mb-1.5 text-xs">Клиенты VK (6)</h4>
                        <div className="grid grid-cols-1 gap-0.5 text-orange-200">
                          <button 
                            onClick={() => insertVkCommand('проанализируй клиента [имя]')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-analyze-client"
                          >
                            <code>проанализируй клиента [имя]</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('синхронизируй VK')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-sync-vk"
                          >
                            <code>синхронизируй VK</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('создай клиента из VK [имя]')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-create-client"
                          >
                            <code>создай клиента из VK [имя]</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('измени клиента [имя] [параметр]')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-modify-client"
                          >
                            <code>измени клиента [имя] [параметр]</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('удали клиента [имя]')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-delete-client"
                          >
                            <code>удали клиента [имя]</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('сделай КП для клиента [имя]')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-create-quote"
                          >
                            <code>сделай КП для клиента [имя]</code>
                          </button>
                        </div>
                      </div>
                      
                      {/* Сообщества */}
                      <div className="bg-gray-700/30 rounded-lg p-2">
                        <h4 className="text-orange-400 font-medium mb-1.5 text-xs">Сообщества (5)</h4>
                        <div className="grid grid-cols-1 gap-0.5 text-orange-200">
                          <button 
                            onClick={() => insertVkCommand('анализируй мои VK сообщества')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-analyze-my-communities"
                          >
                            <code>анализируй мои VK сообщества</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('найди конкурентов в VK')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-find-competitors"
                          >
                            <code>найди конкурентов в VK</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('найди gaps в VK')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-find-gaps"
                          >
                            <code>найди gaps в VK</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('анализируй сообщество [название]')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-analyze-community"
                          >
                            <code>анализируй сообщество [название]</code>
                          </button>
                          <button 
                            onClick={() => insertVkCommand('сравни активность сообществ')}
                            className="hover:bg-gray-600/20 p-1 rounded text-[10px] text-left cursor-pointer w-full"
                            data-testid="vk-command-compare-community-activity"
                          >
                            <code>сравни активность сообществ</code>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Connection Status */}
        {!isConnected && (
          <div className="bg-red-900/20 border-b border-red-500/30 px-4 py-2">
            <p className="text-sm text-red-400" data-testid="text-connection-status">
              Восстановление нейронных связей...
            </p>
          </div>
        )}

        {/* Messages */}
        <MessageList 
          messages={messages} 
          currentUser={currentUser} 
          users={users}
          chatType={currentChatType}
          isLoading={isLoading}
          userId={selectedTargetUserId}
        />

        {/* Message Input */}
        <MessageInput 
          onSendMessage={(content, userId, aiActive, attachments, isDeepResearch) => 
            sendMessage(content, userId, aiActive, attachments, isDeepResearch)
          }
          currentUser={currentUser} 
          isAiActive={isAiActive}
          currentChatType={currentChatType}
          externalMessage={inputMessage}
          onMessageChange={setInputMessage}
        />
      </div>
    </div>
  );
}
