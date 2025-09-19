import React, { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useAuthQuery } from "@/hooks/use-auth";
import { 
  User, 
  MessageCircle, 
  MapPin, 
  Calendar, 
  TrendingUp, 
  ExternalLink,
  UserPlus,
  Star,
  Clock,
  Hash,
  Trash2,
  Send,
  Eye,
  FileText,
  Target
} from "lucide-react";
import { formatTimeAgo } from "@/lib/utils";

interface VkContactWithDetails {
  id: string;
  vkUserId: number;
  firstName?: string;
  lastName?: string;
  screenName?: string;
  photo?: string;
  city?: string;
  country?: string;
  lastMessageDate?: string;
  messageCount: number;
  leadStatus: string;
  businessPotential?: string;
  estimatedOrderValue?: number;
  tags?: string[];
  notes?: string;
  lastSyncAt?: string;
  createdAt: string;
  updatedAt: string;
  wholesaleClientId?: string;
  messages: VkMessage[];
  client?: any;
  isNew?: boolean;
  isGroup?: boolean;
}

interface VkMessage {
  id: string;
  vkMessageId: number;
  vkUserId: number;
  fromId: number;
  text: string;
  date: string;
  attachments?: any[];
  conversationMessageId?: number;
  isRead: boolean;
  isOutgoing: boolean;
  isImportant?: boolean;
  leadScore?: number;
  extractedData?: string;
  aiAnalysis?: string;
  createdAt: string;
}

interface VkMessageTemplate {
  id: string;
  userId: string;
  name: string;
  content: string;
  category: string;
  isActive: boolean;
  usageCount: number;
  tags?: string[];
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

interface VkContactModalProps {
  vkUserId: number | null;
  isOpen: boolean;
  onClose: () => void;
  initialMessage?: string;
}

const getLeadBadgeColor = (leadStatus: string) => {
  switch (leadStatus) {
    case 'hot':
      return 'bg-red-500/20 text-red-400 border-red-500/30';
    case 'warm':
      return 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30';
    case 'cold':
      return 'bg-blue-500/20 text-blue-400 border-blue-500/30';
    case 'converted':
      return 'bg-green-500/20 text-green-400 border-green-500/30';
    default:
      return 'bg-gray-500/20 text-gray-400 border-gray-500/30';
  }
};

const getPotentialBadgeColor = (potential: string) => {
  switch (potential) {
    case 'high':
      return 'bg-red-500/20 text-red-400 border-red-500/30';
    case 'medium':
      return 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30';
    case 'low':
      return 'bg-gray-500/20 text-gray-400 border-gray-500/30';
    default:
      return 'bg-gray-500/20 text-gray-400 border-gray-500/30';
  }
};

export default function VkContactModal({ vkUserId, isOpen, onClose, initialMessage }: VkContactModalProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user: currentUser } = useAuthQuery();
  const [isCreatingClient, setIsCreatingClient] = useState(false);
  const [messageText, setMessageText] = useState("");
  const [showPreview, setShowPreview] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);

  // Автозаполнение поля сообщения при получении initialMessage
  useEffect(() => {
    if (initialMessage && isOpen) {
      setMessageText(initialMessage);
    }
  }, [initialMessage, isOpen]);

  const { data: contactDetails, isLoading, error } = useQuery<VkContactWithDetails>({
    queryKey: ['/api/vk/contacts', vkUserId],
    enabled: isOpen && vkUserId !== null,
  });

  // Load user's message templates
  const { data: templates } = useQuery<VkMessageTemplate[]>({
    queryKey: ['/api/vk/templates', currentUser?.id],
    enabled: isOpen && !!currentUser?.id,
  });

  const createClientMutation = useMutation({
    mutationFn: async (status: 'Действующие' | 'Потенциальные') => {
      if (!contactDetails) throw new Error('No contact data');
      
      const response = await fetch('/api/vk/create-client', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          vkUserId: contactDetails.vkUserId,
          contactData: contactDetails,
          status: status
        }),
      });
      
      if (!response.ok) throw new Error('Failed to create client');
      return response.json();
    },
    onSuccess: (data, status) => {
      toast({
        title: "Клиент создан!",
        description: `Клиент добавлен как ${status}`,
      });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/contacts', vkUserId] });
      queryClient.invalidateQueries({ queryKey: ['/api/clients'] });
    },
    onError: (error) => {
      toast({
        title: "Ошибка",
        description: "Не удалось создать клиента",
        variant: "destructive",
      });
    },
  });

  const deleteContactMutation = useMutation({
    mutationFn: async () => {
      if (!contactDetails) throw new Error('No contact data');
      
      const response = await fetch(`/api/vk/contacts/${contactDetails.vkUserId}`, {
        method: 'DELETE',
      });
      
      if (!response.ok) {
        throw new Error('Failed to delete contact');
      }
      
      return response.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Контакт удален",
        description: `Контакт ${data.deletedContact.firstName} ${data.deletedContact.lastName} успешно удален`,
      });
      
      // Invalidate and refetch VK contacts data
      queryClient.invalidateQueries({ queryKey: ['/api/vk/contacts'] });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/messages'] });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/stats'] });
      
      // Close modal after successful deletion
      onClose();
    },
    onError: (error) => {
      console.error('Delete error:', error);
      toast({
        title: "Ошибка удаления",
        description: "Не удалось удалить контакт. Попробуйте снова.",
        variant: "destructive",
      });
    },
  });

  const sendMessageMutation = useMutation({
    mutationFn: async (message: string) => {
      if (!contactDetails) throw new Error('No contact data');
      
      const response = await fetch('/api/vk/send-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vkUserId: contactDetails.vkUserId,
          message: message,
          userId: currentUser?.id
        }),
      });
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to send message');
      }
      
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: "Сообщение отправлено!",
        description: "Ваше сообщение успешно отправлено через VK",
      });
      
      // Clear message text and close preview
      setMessageText("");
      setShowPreview(false);
      
      // Refresh contact data to show new message
      queryClient.invalidateQueries({ queryKey: ['/api/vk/contacts', vkUserId] });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/messages'] });
    },
    onError: (error: Error) => {
      toast({
        title: "Ошибка отправки",
        description: error.message,
        variant: "destructive",
      });
      setShowPreview(false);
    },
  });

  // Mutation for updating existing client status
  const updateStatusMutation = useMutation({
    mutationFn: async (newStatus: 'Действующие' | 'Потенциальные') => {
      if (!contactDetails?.client) throw new Error('No client found');
      const response = await fetch(`/api/clients/${contactDetails.client.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      if (!response.ok) throw new Error('Failed to update status');
      return response.json();
    },
    onSuccess: (data, newStatus) => {
      toast({
        title: 'Статус обновлен!',
        description: `Клиент перемещен в ${newStatus}`,
      });
      queryClient.invalidateQueries({ queryKey: ['/api/clients'] });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/contacts', vkUserId] });
    },
    onError: () => {
      toast({
        title: 'Ошибка',
        description: 'Не удалось обновить статус',
        variant: 'destructive',
      });
    },
  });

  const handleCreateActiveClient = () => {
    setIsCreatingClient(true);
    createClientMutation.mutate('Действующие');
  };

  const handleCreatePotentialClient = () => {
    setIsCreatingClient(true);
    createClientMutation.mutate('Потенциальные');
  };

  const handleStatusChange = (newStatus: 'Действующие' | 'Потенциальные') => {
    if (contactDetails?.client && contactDetails.client.status !== newStatus) {
      updateStatusMutation.mutate(newStatus);
    }
  };

  const handleDeleteContact = () => {
    if (!contactDetails) return;
    
    const confirmDelete = window.confirm(
      `Вы уверены, что хотите удалить контакт ${contactDetails.firstName} ${contactDetails.lastName}? Это действие нельзя отменить.`
    );
    
    if (confirmDelete) {
      deleteContactMutation.mutate();
    }
  };

  const handleOpenVkProfile = () => {
    if (contactDetails?.vkUserId) {
      let profileUrl = '';
      
      if (contactDetails.isGroup) {
        // For groups/pages, use screenName if available, otherwise club prefix (not public)
        if (contactDetails.screenName) {
          profileUrl = `https://vk.com/${contactDetails.screenName}`;
        } else {
          // Use club prefix for groups - use absolute value for negative group IDs
          const groupId = Math.abs(contactDetails.vkUserId);
          profileUrl = `https://vk.com/club${groupId}`;
        }
      } else {
        // For users, use screenName if available, otherwise id prefix
        if (contactDetails.screenName) {
          profileUrl = `https://vk.com/${contactDetails.screenName}`;
        } else {
          profileUrl = `https://vk.com/id${contactDetails.vkUserId}`;
        }
      }
      
      console.log(`🔗 Opening VK profile: ${profileUrl} for ${contactDetails.isGroup ? 'group' : 'user'} ${contactDetails.vkUserId}, screenName: ${contactDetails.screenName || 'none'}`);
      window.open(profileUrl, '_blank');
    }
  };

  // Apply selected template to message text
  const applyTemplate = (templateId: string) => {
    const template = (templates as VkMessageTemplate[])?.find((t: VkMessageTemplate) => t.id === templateId);
    if (template) {
      setMessageText(template.content);
      setSelectedTemplateId(templateId);
    }
  };

  // Increment template usage when sending through template
  const incrementTemplateUsage = async (templateId: string) => {
    try {
      await fetch(`/api/vk/templates/${templateId}/use`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (error) {
      console.error('Failed to increment template usage:', error);
    }
  };

  const handleSendMessage = () => {
    if (!messageText.trim()) {
      toast({
        title: "Ошибка",
        description: "Введите текст сообщения",
        variant: "destructive",
      });
      return;
    }
    setShowPreview(true);
  };

  const confirmSendMessage = async () => {
    // If message was sent using a template, increment usage count
    if (selectedTemplateId) {
      await incrementTemplateUsage(selectedTemplateId);
    }
    
    sendMessageMutation.mutate(messageText);
    
    // Reset selected template after sending
    setSelectedTemplateId(null);
  };

  const getLastMessageInfo = () => {
    if (!contactDetails?.lastMessageDate) return null;
    
    const lastMessageDate = new Date(contactDetails.lastMessageDate);
    const now = new Date();
    const diffHours = Math.floor((now.getTime() - lastMessageDate.getTime()) / (1000 * 60 * 60));
    
    if (diffHours < 1) return "менее часа назад";
    if (diffHours < 24) return `${diffHours} час${diffHours > 4 ? 'ов' : 'а'} назад`;
    
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays} ${diffDays === 1 ? 'день' : diffDays < 5 ? 'дня' : 'дней'} назад`;
    
    return formatTimeAgo(contactDetails.lastMessageDate);
  };

  if (!vkUserId || !isOpen) return null;

  if (isLoading) {
    return (
      <Dialog open={isOpen} onOpenChange={onClose}>
        <DialogContent className="max-w-4xl bg-black/95 border-blue-500/30 max-h-[80vh] overflow-y-auto">
          <div className="flex items-center justify-center py-8">
            <div className="text-blue-400">Загрузка...</div>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  if (error && !contactDetails) {
    return (
      <Dialog open={isOpen} onOpenChange={onClose}>
        <DialogContent className="max-w-4xl bg-black/95 border-blue-500/30 max-h-[80vh] overflow-y-auto">
          <div className="flex items-center justify-center py-8">
            <div className="text-red-400">
              Ошибка загрузки контакта: {error instanceof Error ? error.message : 'Неизвестная ошибка'}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  if (!contactDetails) {
    return (
      <Dialog open={isOpen} onOpenChange={onClose}>
        <DialogContent className="max-w-4xl bg-black/95 border-blue-500/30 max-h-[80vh] overflow-y-auto">
          <div className="flex items-center justify-center py-8">
            <div className="text-red-400">Контакт не найден</div>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-4xl bg-black/95 border-blue-500/30 max-h-[80vh] overflow-y-auto">
        <DialogHeader className="space-y-4">
          <div className="flex items-start justify-between">
            <div className="flex items-center space-x-4">
              <Avatar className="h-12 w-12">
                <AvatarImage src={contactDetails.photo} />
                <AvatarFallback className="bg-blue-500/20 text-blue-300">
                  {contactDetails.firstName?.[0]}{contactDetails.lastName?.[0]}
                </AvatarFallback>
              </Avatar>
              <div>
                <DialogTitle className="text-xl text-blue-300 flex items-center space-x-2">
                  <span>
                    {contactDetails.firstName} {contactDetails.lastName}
                  </span>
                  {contactDetails.screenName && (
                    <span className="text-sm text-blue-400/70">
                      @{contactDetails.screenName}
                    </span>
                  )}
                </DialogTitle>
                <div className="flex items-center space-x-2 mt-1">
                  {contactDetails.city && (
                    <div className="flex items-center space-x-1 text-sm text-blue-400/70">
                      <MapPin className="h-3 w-3" />
                      <span>{contactDetails.city}, {contactDetails.country}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center space-x-2">
              {/* Показать специальные badges для новых контактов */}
              {contactDetails.isNew && (
                <Badge className="bg-orange-500/20 text-orange-400 border-orange-500/30">
                  Новый контакт
                </Badge>
              )}
              {contactDetails.isGroup && (
                <Badge className="bg-purple-500/20 text-purple-400 border-purple-500/30">
                  {contactDetails.isGroup ? 'Группа/Сообщество' : 'Пользователь'}
                </Badge>
              )}
              
              {/* Показать обычные статусы только для существующих контактов */}
              {!contactDetails.isNew && (
                <>
                  <Badge className={getLeadBadgeColor(contactDetails.leadStatus)}>
                    {contactDetails.leadStatus}
                  </Badge>
                  {contactDetails.businessPotential && (
                    <Badge className={getPotentialBadgeColor(contactDetails.businessPotential)}>
                      {contactDetails.businessPotential}
                    </Badge>
                  )}
                </>
              )}
            </div>
          </div>
        </DialogHeader>

        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 overflow-hidden">
          {/* Contact Info */}
          <div className="lg:col-span-2 space-y-4">
            <div>
              <h3 className="text-lg font-medium text-blue-300 mb-3 flex items-center">
                <User className="h-5 w-5 mr-2" />
                Информация о контакте
              </h3>
              
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-blue-400/70">Сообщений</span>
                  <span className="text-sm text-blue-300">{contactDetails.messageCount}</span>
                </div>
                
                {contactDetails.estimatedOrderValue && (
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-blue-400/70">Потенциальная сумма</span>
                    <span className="text-sm text-green-400">
                      {contactDetails.estimatedOrderValue.toLocaleString()} ₽
                    </span>
                  </div>
                )}

                {contactDetails.lastMessageDate && (
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-blue-400/70">Последнее сообщение</span>
                    <span className="text-sm text-blue-300">
                      {formatTimeAgo(contactDetails.lastMessageDate)}
                    </span>
                  </div>
                )}

                {contactDetails.tags && contactDetails.tags.length > 0 && (
                  <div>
                    <span className="text-sm text-blue-400/70 mb-2 block">Теги</span>
                    <div className="flex flex-wrap gap-1">
                      {contactDetails.tags.map((tag, index) => (
                        <Badge key={index} variant="outline" className="text-xs bg-black/20 border-blue-500/30">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <Separator className="bg-blue-500/20" />

            {/* Send Message */}
            <div className="space-y-3">
              <h4 className="text-sm font-medium text-blue-300 flex items-center">
                <Send className="h-4 w-4 mr-2" />
                Отправить сообщение
              </h4>
              
              <div className="space-y-3">
                {/* Template Selector */}
                {templates && (templates as VkMessageTemplate[]).length > 0 && (
                  <div className="space-y-2">
                    <label className="text-sm text-blue-400 flex items-center gap-2">
                      <FileText className="h-4 w-4" />
                      Быстрые шаблоны
                    </label>
                    <Select onValueChange={applyTemplate}>
                      <SelectTrigger className="bg-black/20 border-blue-500/30 text-blue-300">
                        <SelectValue placeholder="Выберите шаблон..." />
                      </SelectTrigger>
                      <SelectContent className="bg-black/90 border-blue-500/30">
                        {(templates as VkMessageTemplate[]).map((template: VkMessageTemplate) => (
                          <SelectItem 
                            key={template.id} 
                            value={template.id}
                            className="text-blue-300 hover:bg-blue-500/20 focus:bg-blue-500/20"
                          >
                            <div className="flex items-center justify-between w-full">
                              <span>{template.name}</span>
                              <Badge className="ml-2 text-xs bg-blue-500/20 text-blue-400">
                                {template.usageCount} раз
                              </Badge>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <Textarea
                  placeholder="Введите ваше сообщение..."
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  className="min-h-[80px] bg-black/20 border-blue-500/30 text-blue-300 placeholder:text-blue-400/50 resize-none"
                  maxLength={4096}
                />
                
                <div className="flex items-center justify-between text-xs text-blue-400/70">
                  <span>{messageText.length}/4096 символов</span>
                  {contactDetails?.lastMessageDate && (
                    <span>Последний контакт: {getLastMessageInfo()}</span>
                  )}
                </div>
                
                <Button
                  onClick={handleSendMessage}
                  disabled={!messageText.trim() || sendMessageMutation.isPending}
                  className="w-full bg-green-600 hover:bg-green-700 text-white disabled:bg-gray-600"
                >
                  <Eye className="h-4 w-4 mr-2" />
                  Предварительный просмотр
                </Button>
              </div>
            </div>

            <Separator className="bg-blue-500/20" />

            {/* Actions */}
            <div className="space-y-3">
              <Button
                onClick={handleOpenVkProfile}
                variant="outline"
                className="w-full bg-black/20 border-blue-500/30 text-blue-300 hover:bg-blue-500/10"
              >
                <ExternalLink className="h-4 w-4 mr-2" />
                Открыть профиль VK
              </Button>

              {/* Скрыть кнопку удаления для новых контактов */}
              {!contactDetails.isNew && (
                <Button
                  onClick={handleDeleteContact}
                  disabled={deleteContactMutation.isPending}
                  variant="outline"
                  className="w-full bg-red-500/10 border-red-500/30 text-red-400 hover:bg-red-500/20 hover:border-red-500/50"
                >
                  <Trash2 className="h-4 w-4 mr-2" />
                  {deleteContactMutation.isPending ? 'Удаление...' : 'Удалить контакт'}
                </Button>
              )}
              
              {/* Для новых контактов показываем кнопку сохранения */}
              {contactDetails.isNew && (
                <Button
                  variant="outline"
                  className="w-full bg-green-500/10 border-green-500/30 text-green-400 hover:bg-green-500/20"
                  onClick={() => {
                    toast({
                      title: "💾 Сохранение контакта",
                      description: "Контакт будет автоматически сохранен при отправке первого сообщения",
                      duration: 3000,
                    });
                  }}
                >
                  <UserPlus className="h-4 w-4 mr-2" />
                  Сохранить контакт
                </Button>
              )}

              {/* Universal Status Section - shows for all contacts */}
              <div className="space-y-2">
                <h4 className="text-sm font-medium text-blue-300 flex items-center">
                  <TrendingUp className="h-4 w-4 mr-2" />
                  Статус клиента
                </h4>
                
                {contactDetails.client && (
                  <div className="p-2 rounded-lg bg-green-500/10 border border-green-500/30 mb-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-2">
                        <Star className="h-3 w-3 text-green-400" />
                        <span className="text-xs text-green-400">В CRM как:</span>
                      </div>
                      <span className={`text-xs px-2 py-1 rounded border ${
                        contactDetails.client.status === 'Действующие' 
                          ? 'bg-green-500/20 text-green-300 border-green-500/30'
                          : 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                      }`}>
                        {contactDetails.client.status}
                      </span>
                    </div>
                  </div>
                )}
                
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    onClick={contactDetails.client ? () => handleStatusChange('Действующие') : handleCreateActiveClient}
                    disabled={(contactDetails.client && contactDetails.client.status === 'Действующие') || createClientMutation.isPending || updateStatusMutation.isPending}
                    className={`${contactDetails.client && contactDetails.client.status === 'Действующие' ? 'bg-green-500/30 text-green-200' : 'bg-green-500/20 hover:bg-green-500/30 text-green-300'} border border-green-500/30 text-xs`}
                    data-testid="button-set-active-universal"
                  >
                    <TrendingUp className="h-3 w-3 mr-1" />
                    Действующие
                  </Button>
                  <Button
                    onClick={contactDetails.client ? () => handleStatusChange('Потенциальные') : handleCreatePotentialClient}
                    disabled={(contactDetails.client && contactDetails.client.status === 'Потенциальные') || createClientMutation.isPending || updateStatusMutation.isPending}
                    className={`${contactDetails.client && contactDetails.client.status === 'Потенциальные' ? 'bg-blue-500/30 text-blue-200' : 'bg-blue-500/20 hover:bg-blue-500/30 text-blue-300'} border border-blue-500/30 text-xs`}
                    data-testid="button-set-potential-universal"
                  >
                    <Target className="h-3 w-3 mr-1" />
                    Потенциальные
                  </Button>
                </div>
              </div>
            </div>
          </div>

          {/* Message History */}
          <div className="lg:col-span-3 flex flex-col">
            <h3 className="text-lg font-medium text-blue-300 mb-3 flex items-center">
              <MessageCircle className="h-5 w-5 mr-2" />
              История переписки ({contactDetails.messages.length})
            </h3>
            
            <ScrollArea className="flex-1 max-h-[60vh] min-h-80">
              {contactDetails.messages.length > 0 ? (
                <div className="space-y-3">
                  {contactDetails.messages
                    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
                    .map((message) => (
                    <div 
                      key={message.id}
                      className={`p-3 rounded-lg border ${
                        message.isOutgoing 
                          ? 'bg-blue-500/10 border-blue-500/30 ml-8' 
                          : 'bg-black/20 border-gray-500/30 mr-8'
                      }`}
                    >
                      <div className="flex items-start justify-between mb-2">
                        <div className="flex items-center space-x-2">
                          <span className={`text-xs font-medium ${
                            message.isOutgoing ? 'text-blue-400' : 'text-gray-300'
                          }`}>
                            {message.isOutgoing ? 'Исходящее' : 'Входящее'}
                          </span>
                          {message.isImportant && (
                            <Badge className="bg-red-500/20 text-red-400 border-red-500/30 text-xs">
                              Важное
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center space-x-2">
                          {message.leadScore && message.leadScore > 0 && (
                            <span className="text-xs text-yellow-400">
                              Оценка: {message.leadScore}/100
                            </span>
                          )}
                          <span className="text-xs text-gray-400">
                            {formatTimeAgo(message.date)}
                          </span>
                        </div>
                      </div>
                      
                      <p className="text-sm text-gray-300 mb-2">
                        {message.text}
                      </p>

                      {message.aiAnalysis && (
                        <div className="mt-2 p-2 rounded bg-black/30 border-l-2 border-orange-500/50">
                          <span className="text-xs text-orange-400 block mb-1">AI Анализ:</span>
                          <p className="text-xs text-orange-300">{message.aiAnalysis}</p>
                        </div>
                      )}
                      
                      <div className="flex items-center justify-between mt-2">
                        <div className="flex items-center space-x-2">
                          <Hash className="h-3 w-3 text-gray-500" />
                          <span className="text-xs text-gray-500">
                            ID: {message.vkMessageId}
                          </span>
                        </div>
                        <div className="flex items-center space-x-1">
                          <Clock className="h-3 w-3 text-gray-500" />
                          <span className="text-xs text-gray-500">
                            {new Date(message.date).toLocaleString('ru-RU')}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center justify-center h-32">
                  <p className="text-sm text-gray-500">
                    Нет сообщений в истории
                  </p>
                </div>
              )}
            </ScrollArea>
          </div>
        </div>
      </DialogContent>

      {/* Message Preview Modal */}
      <Dialog open={showPreview} onOpenChange={setShowPreview}>
        <DialogContent className="max-w-2xl max-h-[90vh] bg-black/95 border-yellow-500/30 flex flex-col">
          <DialogHeader className="flex-shrink-0">
            <DialogTitle className="text-xl text-yellow-300 flex items-center">
              <Eye className="h-5 w-5 mr-2" />
              Подтвердите отправку сообщения
            </DialogTitle>
          </DialogHeader>
          
          <ScrollArea className="flex-1 pr-4">
            <div className="space-y-4">
              {/* Recipient Info */}
              <div className="p-4 rounded-lg bg-blue-500/10 border border-blue-500/30">
                <div className="flex items-center space-x-3">
                  <Avatar className="h-8 w-8">
                    <AvatarImage src={contactDetails?.photo} />
                    <AvatarFallback className="bg-blue-500/20 text-blue-300 text-sm">
                      {contactDetails?.firstName?.[0]}{contactDetails?.lastName?.[0]}
                    </AvatarFallback>
                  </Avatar>
                  <div>
                    <div className="font-medium text-blue-300">
                      {contactDetails?.firstName} {contactDetails?.lastName}
                    </div>
                    <div className="text-sm text-blue-400/70">
                      @{contactDetails?.screenName || `id${contactDetails?.vkUserId}`}
                    </div>
                  </div>
                </div>
              </div>

              {/* Message Preview */}
              <div>
                <h4 className="text-sm font-medium text-yellow-300 mb-2">Предварительный просмотр сообщения:</h4>
                <div className="p-4 rounded-lg bg-green-500/10 border border-green-500/30 max-h-60 overflow-y-auto">
                  <p className="text-green-300 whitespace-pre-wrap">{messageText}</p>
                </div>
                <div className="text-xs text-gray-400 mt-2">
                  Длина: {messageText.length} символов
                </div>
              </div>

              {/* Safety Warnings */}
              <div className="space-y-2 p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/30">
                <h4 className="text-sm font-medium text-yellow-300 flex items-center">
                  ⚠️ Важные напоминания:
                </h4>
                <ul className="text-xs text-yellow-200 space-y-1">
                  <li>• Сообщение будет отправлено через VK API</li>
                  <li>• Убедитесь, что текст не выглядит как спам</li>
                  {contactDetails?.lastMessageDate && (
                    <li>• Последнее сообщение этому контакту: {getLastMessageInfo()}</li>
                  )}
                  <li>• Отправляйте только персонализированные сообщения</li>
                </ul>
              </div>
            </div>
          </ScrollArea>

          {/* Action Buttons - Fixed at bottom */}
          <div className="flex justify-end space-x-3 pt-4 border-t border-gray-600/30 flex-shrink-0">
            <Button
              variant="outline"
              onClick={() => setShowPreview(false)}
              className="bg-black/20 border-gray-500/30 text-gray-300 hover:bg-gray-500/10"
            >
              Редактировать
            </Button>
            <Button
              variant="outline"
              onClick={() => setShowPreview(false)}
              className="bg-black/20 border-red-500/30 text-red-400 hover:bg-red-500/10"
            >
              Отменить
            </Button>
            <Button
              onClick={confirmSendMessage}
              disabled={sendMessageMutation.isPending}
              className="bg-green-600 hover:bg-green-700 text-white"
            >
              <Send className="h-4 w-4 mr-2" />
              {sendMessageMutation.isPending ? "Отправка..." : "Отправить"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}