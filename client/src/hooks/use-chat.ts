import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { User, MessageWithUser } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { useWebSocket } from "./use-websocket";

// HELPER: Единая логика для вычисления ключей кэша (изоляция аккаунтов)
const getCacheUserKey = (chatType: string, currentUserId?: string, targetUserId?: string) => {
  if (chatType === "private") return targetUserId;
  if (chatType === "general") return undefined;
  return currentUserId; // design/wholesale - изолированы по currentUser
};

export function useChat(chatType: "general" | "private" | "design" | "wholesale" = "general", userId?: string) {
  const [currentUserId, setCurrentUserId] = useState<string>();
  const queryClient = useQueryClient();

  // Получаем текущего авторизованного пользователя
  const { data: currentUser } = useQuery<User | null>({
    queryKey: ["/api/auth/me"],
    retry: false,
  });

  // Fetch users (for admin panels)
  const { data: users = [] } = useQuery<User[]>({
    queryKey: ["/api/users"],
    enabled: !!currentUser, // Только если пользователь авторизован
  });

  // Fetch messages with authentication  
  // ИЗОЛЯЦИЯ КЭША: используем helper функцию для единообразного вычисления ключей
  const queryUserId = getCacheUserKey(chatType, currentUser?.id, userId);
  const { data: messages = [], isLoading } = useQuery<MessageWithUser[]>({
    queryKey: ["/api/messages", chatType, queryUserId],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (chatType) params.append("chatType", chatType);
      // Для изолированных чатов отправляем правильный userId 
      const userIdToSend = chatType === "private" ? userId : currentUser?.id;
      if (userIdToSend && (chatType === "private" || chatType === "wholesale" || chatType === "design")) {
        params.append("userId", userIdToSend);
      }
      
      const response = await fetch(`/api/messages?${params.toString()}`, {
        credentials: "include" // Важно: отправляем cookies для авторизации
      });
      if (!response.ok) throw new Error("Failed to fetch messages");
      return response.json();
    },
    enabled: !!currentUser, // Только если пользователь авторизован
    refetchOnWindowFocus: false,
    // ВАЖНО: отключаем refetchInterval, поскольку WebSocket обновляет данные в реальном времени
    // refetchInterval перезаписывал кеш и стирал изображения, добавленные через WebSocket
  });

  // Устанавливаем ID текущего пользователя из данных авторизации
  useEffect(() => {
    if (currentUser && !currentUserId) {
      setCurrentUserId(currentUser.id);
    }
  }, [currentUser, currentUserId]);

  const { sendMessage: sendWSMessage, socket } = useWebSocket(currentUserId);

  // Handle WebSocket message updates for streaming
  useEffect(() => {
    if (!socket) return;

    // Debounce for message updates to prevent race conditions
    let updateTimeouts: Map<string, NodeJS.Timeout> = new Map();
    // Накапливаем обновления для каждого сообщения
    let pendingUpdates: Map<string, any> = new Map();

    const handleMessage = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        console.log('📨 WebSocket message received:', data.type, data);
        
        if (data.type === "message_update") {
          // Update existing message in cache for streaming
          const messageUpdate = data.data;
          console.log('🔄 Updating message:', messageUpdate.id, messageUpdate.content);
          
          // ВАЖНО: Накапливаем обновления вместо их отмены
          const existingUpdate = pendingUpdates.get(messageUpdate.id) || {};
          const accumulatedUpdate = {
            ...existingUpdate,
            ...messageUpdate,
            // Сохраняем attachments если они были в предыдущих обновлениях (используем nullish coalescing)
            attachments: messageUpdate.attachments ?? existingUpdate.attachments,
            attachmentTypes: messageUpdate.attachmentTypes ?? existingUpdate.attachmentTypes,
            attachmentNames: messageUpdate.attachmentNames ?? existingUpdate.attachmentNames,
          };
          pendingUpdates.set(messageUpdate.id, accumulatedUpdate);
          
          // Clear previous timeout for this message to debounce updates
          const existingTimeout = updateTimeouts.get(messageUpdate.id);
          if (existingTimeout) {
            clearTimeout(existingTimeout);
          }
          
          // Debounce updates with 50ms delay to prevent race conditions
          const timeout = setTimeout(() => {
            // Получаем накопленное обновление
            const finalUpdate = pendingUpdates.get(messageUpdate.id) || messageUpdate;
            
            // КРИТИЧЕСКОЕ ИСПРАВЛЕНИЕ: Используем chatType и privateChatUserId из СООБЩЕНИЯ, а не из текущего хука!
            // Это предотвращает попадание AI сообщений из wholesale в general чат
            const messageChatType = finalUpdate.chatType || chatType || "general";
            const cacheUserId = getCacheUserKey(messageChatType, currentUser?.id, finalUpdate.privateChatUserId || userId);
            console.log(`🔧 Cache update key: ["/api/messages", "${messageChatType}", ${cacheUserId}]`);
            console.log(`📋 Applying accumulated update:`, finalUpdate);
            
            queryClient.setQueryData<MessageWithUser[]>(["/api/messages", messageChatType, cacheUserId], (oldMessages) => {
              if (!oldMessages) return oldMessages;
              
              // Check if message exists in cache
              const messageExists = oldMessages.some(msg => msg.id === finalUpdate.id);
              
              if (!messageExists) {
                // Create placeholder for streaming message if it doesn't exist yet (race condition fix)
                console.log(`✨ Creating placeholder for streaming message: ${finalUpdate.id}`);
                const placeholder = {
                  id: finalUpdate.id,
                  content: finalUpdate.content || "",
                  userId: null,
                  isAI: true,
                  timestamp: new Date(),
                  isTyping: true,
                  chatType: messageChatType,
                  privateChatUserId: cacheUserId || null,
                  attachments: finalUpdate.attachments ?? null,
                  attachmentTypes: finalUpdate.attachmentTypes ?? null,
                  attachmentNames: finalUpdate.attachmentNames ?? null,
                  originalImageUrl: null,
                  editPrompt: null,
                  user: undefined
                };
                return [...oldMessages, placeholder];
              }
              
              // Update existing message
              return oldMessages.map(msg => 
                msg.id === finalUpdate.id 
                  ? { 
                      ...msg, 
                      content: finalUpdate.content,
                      // ВАЖНО: Сохраняем attachments если они уже есть, или устанавливаем новые (nullish coalescing)
                      attachments: finalUpdate.attachments ?? msg.attachments,
                      attachmentTypes: finalUpdate.attachmentTypes ?? msg.attachmentTypes,  
                      attachmentNames: finalUpdate.attachmentNames ?? msg.attachmentNames,
                      isTyping: finalUpdate.isComplete === true ? false : msg.isTyping
                    }
                  : msg
              );
            });
            
            // Очищаем накопленные данные для этого сообщения
            pendingUpdates.delete(messageUpdate.id);
            updateTimeouts.delete(messageUpdate.id);
          }, 50);
          
          updateTimeouts.set(messageUpdate.id, timeout);
          
        } else if (data.type === "message") {
          // New message received - add to cache immediately
          console.log('💬 New message received');
          const newMessage = data.data;
          
          // ИЗОЛЯЦИЯ КЭША: используем helper функцию для единообразного вычисления ключей
          const messageChatType = newMessage.chatType || "general";
          const messageUserId = getCacheUserKey(messageChatType, currentUser?.id, newMessage.privateChatUserId);
          console.log(`🔧 New message cache key: ["/api/messages", "${messageChatType}", ${messageUserId}]`);
          
          queryClient.setQueryData<MessageWithUser[]>(["/api/messages", messageChatType, messageUserId], (oldMessages) => {
            if (!oldMessages) return [newMessage];
            
            // Check if message with same ID exists (placeholder or duplicate)
            const existingIndex = oldMessages.findIndex(msg => msg.id === newMessage.id);
            
            if (existingIndex !== -1) {
              // MERGE: Replace existing placeholder/message with final authoritative message
              console.log(`🔄 Merging/updating existing message: ${newMessage.id}`);
              const existingMessage = oldMessages[existingIndex];
              const updatedMessages = [...oldMessages];
              updatedMessages[existingIndex] = {
                ...newMessage,
                // ВАЖНО: Сохраняем attachments из предыдущего сообщения если в новом их нет
                attachments: newMessage.attachments ?? existingMessage.attachments,
                attachmentTypes: newMessage.attachmentTypes ?? existingMessage.attachmentTypes,
                attachmentNames: newMessage.attachmentNames ?? existingMessage.attachmentNames,
                isTyping: false // Ensure final message is not marked as typing
              };
              return updatedMessages;
            }
            
            // Weak duplicate check for content+timestamp (only if different IDs)
            const contentExists = oldMessages.some(msg => 
              msg.content === newMessage.content && 
              msg.timestamp && newMessage.timestamp &&
              Math.abs(new Date(msg.timestamp).getTime() - new Date(newMessage.timestamp).getTime()) < 1000
            );
            
            if (contentExists) {
              console.log(`🔍 Content duplicate detected, skipping`);
              return oldMessages;
            }
            
            return [...oldMessages, newMessage];
          });
        } else if (data.type === "client_created") {
          // New client created - invalidate client queries to refresh data
          console.log('👤 New client created:', data.data);
          queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
        } else if (data.type === "client_updated") {
          // Client updated - invalidate client queries to refresh data  
          console.log('👤 Client updated:', data.data);
          queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
        } else if (data.type === "user_status") {
          // Update user online status globally
          console.log('👤 User status update:', data.data);
          queryClient.setQueryData<User[]>(["/api/users"], (oldUsers) => {
            if (!oldUsers) return oldUsers;
            return oldUsers.map(user => 
              user.id === data.data.userId 
                ? { ...user, isOnline: data.data.isOnline }
                : user
            );
          });
        }
      } catch (error) {
        console.error('Error parsing WebSocket message:', error);
      }
    };

    socket.addEventListener('message', handleMessage);

    return () => {
      socket.removeEventListener('message', handleMessage);
      // Clear all pending timeouts
      updateTimeouts.forEach(timeout => clearTimeout(timeout));
      updateTimeouts.clear();
      // Clear pending updates to prevent memory leaks
      pendingUpdates.clear();
    };
  }, [socket, queryClient, chatType, userId]);

  // Send message mutation with optimistic updates
  const sendMessageMutation = useMutation({
    mutationFn: async (data: { 
      content: string; 
      userId: string; 
      isAiActive?: boolean; 
      chatType?: string; 
      privateChatUserId?: string;
      attachments?: any[];
      isDeepResearch?: boolean;
    }) => {
      const messageData: any = {
        content: data.content,
        userId: data.userId,
        isAI: false,
        isTyping: false,
        isAiActive: data.isAiActive,
        chatType: data.chatType || "general",
        privateChatUserId: data.privateChatUserId,
        isDeepResearch: data.isDeepResearch,
      };

      // Add file attachments if present
      if (data.attachments && Array.isArray(data.attachments) && data.attachments.length > 0) {
        messageData.attachments = data.attachments.map(file => file.url);
        messageData.attachmentTypes = data.attachments.map(file => file.mimetype);
        messageData.attachmentNames = data.attachments.map(file => file.originalName);
      }

      const response = await apiRequest("/api/messages", {
        method: "POST",
        body: JSON.stringify(messageData)
      });
      return response.json();
    },
    onMutate: async (variables) => {
      // Cancel outgoing refetches
      await queryClient.cancelQueries({ queryKey: ["/api/messages"] });

      // Create optimistic message
      const user = users.find(u => u.id === variables.userId);
      const optimisticMessage: MessageWithUser = {
        id: `temp-${Date.now()}`, // Temporary ID
        content: variables.content,
        userId: variables.userId,
        isAI: false,
        isTyping: false,
        chatType: variables.chatType || "general",
        privateChatUserId: variables.privateChatUserId || null,
        timestamp: new Date(),
        attachments: variables.attachments?.map(file => file.url) || null,
        attachmentTypes: variables.attachments?.map(file => file.mimetype) || null,
        attachmentNames: variables.attachments?.map(file => file.originalName) || null,
        originalImageUrl: null,
        editPrompt: null,
        user: user || undefined,
      };

      // Add optimistic update to cache
      const actualChatType = variables.chatType || "general";
      const actualUserId = variables.privateChatUserId;
      
      queryClient.setQueryData<MessageWithUser[]>(["/api/messages", actualChatType, actualUserId], (oldMessages) => {
        return [...(oldMessages || []), optimisticMessage];
      });

      return { optimisticMessage };
    },
    onSuccess: (newMessage, variables, context) => {
      // Replace optimistic message with real one
      const actualChatType = variables.chatType || "general";
      const actualUserId = variables.privateChatUserId;
      
      queryClient.setQueryData<MessageWithUser[]>(["/api/messages", actualChatType, actualUserId], (oldMessages) => {
        return (oldMessages || []).map(msg => 
          msg.id === context?.optimisticMessage.id ? newMessage : msg
        );
      });
    },
    onError: (error, variables, context) => {
      // Remove optimistic update on error
      const actualChatType = variables.chatType || "general";
      const actualUserId = variables.privateChatUserId;
      
      queryClient.setQueryData<MessageWithUser[]>(["/api/messages", actualChatType, actualUserId], (oldMessages) => {
        return (oldMessages || []).filter(msg => msg.id !== context?.optimisticMessage.id);
      });
    },
  });

  // WebSocket connection handling will be done through the useWebSocket hook

  const sendMessage = (content: string, userIdToSend?: string, isAiActive?: boolean, attachments?: any[], isDeepResearch?: boolean) => {
    // Используем текущего авторизованного пользователя
    const actualUserId = currentUser?.id;
    if (actualUserId) {
      sendMessageMutation.mutate({ 
        content, 
        userId: actualUserId, 
        isAiActive: isAiActive || false,
        chatType: chatType,
        privateChatUserId: userIdToSend,
        attachments: attachments || [],
        isDeepResearch: isDeepResearch || false
      });
    }
  };

  return {
    users,
    messages,
    sendMessage,
    isLoading,
    currentUserId,
  };
}
