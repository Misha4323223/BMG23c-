import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Eye, Settings, RefreshCw, CheckCircle, X, ExternalLink, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { User } from "@shared/schema";
import VkContactModal from "./vk-contact-modal";
import VkContactCard from "./vk-contact-card";

interface VkMonitoringProps {
  currentUser: User | null;
}

interface VkStats {
  totalContacts: number;
  hotLeads: number;
  warmLeads: number;
  coldLeads: number;
  unreadMessages: number;
  totalMessages: number;
  lastSync: string;
}

interface VkSettings {
  isActive: boolean;
  syncInterval: number;
  autoReplyEnabled: boolean;
  notificationsEnabled: boolean;
  leadScoringEnabled: boolean;
  accessToken?: string;
}

interface VkMessage {
  id: string;
  vkMessageId: number;
  vkUserId: number;
  text: string;
  isRead: boolean;
  isOutgoing: boolean;
  leadScore: number;
  createdAt: string;
  contact?: {
    firstName: string;
    lastName: string;
    leadStatus: string;
  };
}

export default function VkMonitoring({ currentUser }: VkMonitoringProps) {
  const [showSettings, setShowSettings] = useState(false);
  const [accessToken, setAccessToken] = useState("");
  const [selectedVkUserId, setSelectedVkUserId] = useState<number | null>(null);
  const [isContactModalOpen, setIsContactModalOpen] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // VK Statistics Query
  const { data: vkStats, isLoading: statsLoading } = useQuery<VkStats>({
    queryKey: ['/api/vk/stats'],
    refetchInterval: 30000, // Refresh every 30 seconds
  });

  // VK Settings Query
  const { data: vkSettings, isLoading: settingsLoading } = useQuery<VkSettings>({
    queryKey: currentUser ? [`/api/vk/settings/${currentUser.id}`] : [],
    enabled: !!currentUser,
  });


  // Unread Messages Query
  const { data: unreadMessages } = useQuery<VkMessage[]>({
    queryKey: ['/api/vk/messages/unread'],
    enabled: vkSettings?.isActive === true,
    refetchInterval: 15000,
  });

  // Update VK Settings Mutation
  const updateSettingsMutation = useMutation({
    mutationFn: async (settings: Partial<VkSettings>) => {
      if (!currentUser) throw new Error("User not found");
      
      const response = await fetch(`/api/vk/settings/${currentUser.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      
      if (!response.ok) throw new Error('Failed to update VK settings');
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/vk/settings/${currentUser?.id}`] });
      toast({
        title: "Настройки VK обновлены",
        description: "Изменения успешно сохранены",
      });
    },
    onError: () => {
      toast({
        title: "Ошибка",
        description: "Не удалось обновить настройки VK",
        variant: "destructive",
      });
    },
  });

  // Manual Sync Mutation
  const syncMutation = useMutation({
    mutationFn: async () => {
      if (!currentUser) throw new Error("User not found");
      
      const response = await fetch(`/api/vk/sync/${currentUser.id}`, {
        method: 'POST',
      });
      
      if (!response.ok) throw new Error('Failed to sync VK data');
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/vk/stats'] });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/messages/unread'] });
      toast({
        title: "Синхронизация VK",
        description: "Данные успешно обновлены",
      });
    },
  });

  // Delete All Messages Mutation
  const deleteAllMessagesMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch('/api/vk/messages', {
        method: 'DELETE',
      });
      
      if (!response.ok) throw new Error('Failed to delete all VK messages');
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/vk/stats'] });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/messages/unread'] });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/messages'] });
      toast({
        title: "Сообщения удалены",
        description: "Все VK сообщения успешно удалены",
      });
    },
    onError: () => {
      toast({
        title: "Ошибка удаления",
        description: "Не удалось удалить сообщения",
        variant: "destructive",
      });
    },
  });

  const handleToggleActive = (isActive: boolean) => {
    updateSettingsMutation.mutate({ isActive });
  };

  const handleSaveAccessToken = () => {
    if (!accessToken.trim()) {
      toast({
        title: "Ошибка",
        description: "Введите токен доступа VK",
        variant: "destructive",
      });
      return;
    }

    updateSettingsMutation.mutate({ 
      accessToken: accessToken.trim(),
      isActive: true
    });
    setAccessToken("");
    setShowSettings(false);
  };

  const formatTimeAgo = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    
    if (diffMins < 1) return "только что";
    if (diffMins < 60) return `${diffMins} мин назад`;
    if (diffMins < 1440) return `${Math.floor(diffMins / 60)} ч назад`;
    return `${Math.floor(diffMins / 1440)} дн назад`;
  };

  const getLeadBadgeColor = (status: string) => {
    switch (status) {
      case 'hot': return 'bg-red-500/20 text-red-400 border-red-500/30';
      case 'warm': return 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30';
      case 'cold': return 'bg-blue-500/20 text-blue-400 border-blue-500/30';
      default: return 'bg-gray-500/20 text-gray-400 border-gray-500/30';
    }
  };

  const handleOpenContactModal = (vkUserId: number) => {
    setSelectedVkUserId(vkUserId);
    setIsContactModalOpen(true);
  };

  const handleCloseContactModal = () => {
    setIsContactModalOpen(false);
    setSelectedVkUserId(null);
  };

  // Handle contact deletion from VK cards
  const handleContactDelete = (vkUserId: number) => {
    // Invalidate all VK related queries to refresh the data
    queryClient.invalidateQueries({ queryKey: ['/api/vk/contacts'] });
    queryClient.invalidateQueries({ queryKey: ['/api/vk/messages/unread'] });
    queryClient.invalidateQueries({ queryKey: ['/api/vk/messages'] });
    queryClient.invalidateQueries({ queryKey: ['/api/vk/stats'] });
  };

  const handleDeleteAllMessages = () => {
    deleteAllMessagesMutation.mutate();
  };

  if (!currentUser) {
    return (
      <div className="p-4">
        <div className="text-center text-gray-500">
          Войдите в систему для доступа к VK мониторингу
        </div>
      </div>
    );
  }

  return (
    <div className="p-4">
      {/* VK Integration Header */}
      <div className="holographic rounded-xl p-3 neon-glow bg-blue-500/10 mb-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center space-x-3">
            <div className="w-8 h-8 bg-blue-500/20 rounded-full flex items-center justify-center neon-glow">
              <MessageCircle className="text-sm text-blue-300" />
            </div>
            <div>
              <span className="font-medium text-blue-300 block">VK Мониторинг</span>
              <div className="flex items-center space-x-2 mt-1">
                <div className={`w-2 h-2 rounded-full ${vkSettings?.isActive ? 'bg-green-400 animate-pulse' : 'bg-gray-500'}`}></div>
                <span className="text-xs text-blue-400">
                  {vkSettings?.isActive ? 'Активен' : 'Не активен'}
                </span>
              </div>
            </div>
          </div>
          <div className="flex items-center space-x-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => syncMutation.mutate()}
              disabled={syncMutation.isPending || !vkSettings?.isActive}
              className="text-blue-400 hover:text-blue-300 hover:bg-blue-900/20 p-2"
              data-testid="button-vk-sync"
            >
              <RefreshCw className={`h-4 w-4 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowSettings(!showSettings)}
              className="text-blue-400 hover:text-blue-300 hover:bg-blue-900/20 p-2"
              data-testid="button-vk-settings"
            >
              <Settings className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Quick Stats */}
        {vkStats && (
          <div className="grid grid-cols-1 gap-2">
            <div className="text-center p-2 rounded bg-black/20">
              <div className="text-lg font-bold text-blue-400">{vkStats.unreadMessages}</div>
              <div className="text-xs text-blue-300">Непрочитанные сообщения</div>
            </div>
          </div>
        )}
      </div>

      {/* Settings Panel */}
      {showSettings && (
        <div className="holographic rounded-xl p-4 neon-glow bg-black/20 mb-4">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-medium text-blue-300">Настройки VK</h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowSettings(false)}
              className="text-gray-400 hover:text-gray-300 p-1"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className="space-y-4">
            {/* Connection Status */}
            <div className="flex items-center justify-between">
              <Label htmlFor="vk-active" className="text-sm text-blue-300">
                Активировать VK мониторинг
              </Label>
              <Switch
                id="vk-active"
                checked={vkSettings?.isActive || false}
                onCheckedChange={handleToggleActive}
                disabled={updateSettingsMutation.isPending}
              />
            </div>

            <Separator className="bg-blue-500/20" />

            {/* Access Token Input - only show if VK is not active */}
            {!vkSettings?.isActive && (
              <div className="space-y-2">
                <Label htmlFor="access-token" className="text-sm text-blue-300">
                  Токен доступа VK API
                </Label>
                <div className="flex space-x-2">
                  <Input
                    id="access-token"
                    type="password"
                    placeholder="Введите ваш VK токен..."
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    className="bg-black/20 border-blue-500/30 text-blue-100"
                  />
                  <Button
                    onClick={handleSaveAccessToken}
                    disabled={!accessToken.trim() || updateSettingsMutation.isPending}
                    className="bg-blue-600 hover:bg-blue-700 text-white"
                  >
                    <CheckCircle className="h-4 w-4" />
                  </Button>
                </div>
                <p className="text-xs text-blue-400/70">
                  Получите токен доступа в настройках VK API для вашего приложения
                </p>
              </div>
            )}
            
            {/* Token loaded from secrets message */}
            {vkSettings?.isActive && (
              <div className="p-3 rounded-lg bg-green-500/10 border border-green-500/30">
                <div className="flex items-center space-x-2">
                  <CheckCircle className="h-4 w-4 text-green-400" />
                  <span className="text-sm text-green-400">Токен загружен из секретов Replit</span>
                </div>
                <p className="text-xs text-green-300 mt-1">
                  VK интеграция активирована автоматически
                </p>
              </div>
            )}

            {/* Additional Settings */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="text-sm text-blue-300">Уведомления</Label>
                <Switch
                  checked={vkSettings?.notificationsEnabled || false}
                  onCheckedChange={(enabled) => updateSettingsMutation.mutate({ notificationsEnabled: enabled })}
                />
              </div>
              <div className="flex items-center justify-between">
                <Label className="text-sm text-blue-300">Оценка лидов</Label>
                <Switch
                  checked={vkSettings?.leadScoringEnabled || false}
                  onCheckedChange={(enabled) => updateSettingsMutation.mutate({ leadScoringEnabled: enabled })}
                />
              </div>
              
              {/* Delete All Messages Button */}
              <div className="pt-2 border-t border-blue-500/20">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleDeleteAllMessages}
                  disabled={deleteAllMessagesMutation.isPending}
                  className="w-full text-red-400 border-red-500/30 hover:bg-red-500/10 hover:border-red-500/50"
                >
                  {deleteAllMessagesMutation.isPending ? (
                    <div className="flex items-center space-x-2">
                      <div className="animate-spin h-4 w-4 border-2 border-red-400 border-t-transparent rounded-full" />
                      <span>Удаление...</span>
                    </div>
                  ) : (
                    <div className="flex items-center space-x-2">
                      <Trash2 className="h-4 w-4" />
                      <span>Удалить все сообщения</span>
                    </div>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VK Data Tabs */}
      {vkSettings?.isActive && (
        <div className="space-y-4">
          <h3 className="text-lg font-medium text-blue-300 mb-3 flex items-center">
            <Eye className="h-5 w-5 mr-2" />
            Сообщения
          </h3>
          
          <div className="space-y-3">
            <ScrollArea className="h-48">
              {unreadMessages && unreadMessages.length > 0 ? (
                <div className="grid grid-cols-1 gap-3">
                  {unreadMessages.map((message) => (
                    <VkContactCard
                      key={message.id}
                      message={message}
                      onClick={() => handleOpenContactModal(message.vkUserId)}
                      className="border-blue-500/30 hover:bg-blue-500/5"
                      onDelete={handleContactDelete}
                    />
                  ))}
                </div>
              ) : (
                <div className="text-center py-8">
                  <p className="text-sm text-gray-500">
                    Нет непрочитанных сообщений
                  </p>
                </div>
              )}
            </ScrollArea>
          </div>
        </div>
      )}

      {/* Setup Message for Inactive VK */}
      {!vkSettings?.isActive && (
        <div className="text-center py-8">
          <div className="w-16 h-16 bg-blue-500/20 rounded-full flex items-center justify-center neon-glow mx-auto mb-4">
            <MessageCircle className="text-2xl text-blue-300" />
          </div>
          <h3 className="text-lg font-medium text-blue-300 mb-2">
            VK Мониторинг отключен
          </h3>
          <p className="text-sm text-blue-400/70 max-w-xs mx-auto mb-4">
            Настройте интеграцию с VK для мониторинга сообщений и автоматического поиска клиентов
          </p>
          <Button
            onClick={() => setShowSettings(true)}
            className="bg-blue-600 hover:bg-blue-700 text-white"
            data-testid="button-setup-vk"
          >
            <Settings className="h-4 w-4 mr-2" />
            Настроить VK
          </Button>
        </div>
      )}

      {/* VK Contact Modal */}
      <VkContactModal
        vkUserId={selectedVkUserId}
        isOpen={isContactModalOpen}
        onClose={handleCloseContactModal}
      />
    </div>
  );
}