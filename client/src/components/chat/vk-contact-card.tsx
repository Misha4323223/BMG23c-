import React from "react";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { 
  MapPin, 
  MessageCircle, 
  Calendar, 
  TrendingUp,
  DollarSign,
  Clock,
  Trash2
} from "lucide-react";
import { formatTimeAgo } from "@/lib/utils";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";

interface VkContact {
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
  lastSyncAt?: string;
  createdAt: string;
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

interface VkContactCardProps {
  contact?: VkContact;
  message?: VkMessage;
  onClick: () => void;
  className?: string;
  onDelete?: (vkUserId: number) => void;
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

const getLeadStatusDisplay = (status: string) => {
  switch (status) {
    case 'hot': return 'Горячий';
    case 'warm': return 'Тёплый';
    case 'cold': return 'Холодный';
    case 'converted': return 'Клиент';
    default: return status;
  }
};

const getPotentialDisplay = (potential: string) => {
  switch (potential) {
    case 'high': return 'Высокий';
    case 'medium': return 'Средний';
    case 'low': return 'Низкий';
    default: return potential;
  }
};

export default function VkContactCard({ contact, message, onClick, className = "", onDelete }: VkContactCardProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Delete mutation
  const deleteMutation = useMutation({
    mutationFn: async (vkUserId: number) => {
      const response = await fetch(`/api/vk/contacts/${vkUserId}`, {
        method: 'DELETE',
      });
      
      if (!response.ok) {
        if (response.status === 404) {
          throw new Error('Contact not found (404)');
        }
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
      queryClient.invalidateQueries({ queryKey: ['/api/vk/messages/hot-leads'] });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/messages/unread'] });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/stats'] });
      
      // Call optional callback
      if (onDelete) {
        onDelete(data.deletedContact.vkUserId);
      }
    },
    onError: (error: any) => {
      console.error('Delete error:', error);
      
      // If contact is already deleted (404), treat as success
      if (error.message?.includes('404') || error.message?.includes('not found')) {
        toast({
          title: "Контакт удален",
          description: "Контакт уже был удален",
        });
        
        // Still invalidate queries to refresh the UI
        queryClient.invalidateQueries({ queryKey: ['/api/vk/contacts'] });
        queryClient.invalidateQueries({ queryKey: ['/api/vk/messages'] });
        queryClient.invalidateQueries({ queryKey: ['/api/vk/messages/hot-leads'] });
        queryClient.invalidateQueries({ queryKey: ['/api/vk/messages/unread'] });
        queryClient.invalidateQueries({ queryKey: ['/api/vk/stats'] });
        
        // Call optional callback
        if (onDelete) {
          onDelete(displayData.vkUserId);
        }
      } else {
        toast({
          title: "Ошибка удаления",
          description: "Не удалось удалить контакт. Попробуйте снова.",
          variant: "destructive",
        });
      }
    },
  });

  const handleDelete = (e: React.MouseEvent) => {
    e.stopPropagation(); // Prevent card click
    
    const confirmDelete = window.confirm(
      `Вы уверены, что хотите удалить контакт ${displayData.firstName} ${displayData.lastName}? Это действие нельзя отменить.`
    );
    
    if (confirmDelete) {
      deleteMutation.mutate(displayData.vkUserId);
    }
  };
  // Determine data source - either from contact or message with full contact data
  const displayData = contact || (message?.contact ? {
    ...message.contact,
    vkUserId: message.vkUserId,
    lastMessageDate: message.createdAt,
  } : message ? {
    firstName: '',
    lastName: '',
    leadStatus: 'cold' as const,
    vkUserId: message.vkUserId,
    messageCount: 1,
    photo: undefined,
    city: undefined,
    country: undefined,
    lastMessageDate: message.createdAt,
    businessPotential: undefined,
    estimatedOrderValue: undefined
  } : {
    firstName: '',
    lastName: '',
    leadStatus: 'cold' as const,
    vkUserId: 0,
    messageCount: 0,
    photo: undefined,
    city: undefined,
    country: undefined,
    lastMessageDate: undefined,
    businessPotential: undefined,
    estimatedOrderValue: undefined
  });

  const fullName = `${displayData.firstName || ''} ${displayData.lastName || ''}`.trim() || 'Неизвестный пользователь';
  const initials = `${displayData.firstName?.[0] || '?'}${displayData.lastName?.[0] || ''}`;

  return (
    <Card 
      className={`bg-black/30 border-blue-500/20 hover:border-blue-500/40 transition-colors cursor-pointer ${className}`}
      onClick={onClick}
      data-testid={`vk-contact-card-${displayData.vkUserId}`}
    >
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between">
          <div className="flex items-center space-x-2">
            <Avatar className="h-8 w-8 ring-2 ring-blue-500/30">
              <AvatarImage src={displayData.photo} />
              <AvatarFallback className="bg-blue-500/20 text-blue-300 font-medium text-xs">
                {initials}
              </AvatarFallback>
            </Avatar>
            <CardTitle className="text-sm text-blue-300" data-testid="text-contact-name">
              {fullName}
            </CardTitle>
          </div>
          <div className="flex items-center space-x-2">
            <Badge 
              className={`${getLeadBadgeColor(displayData.leadStatus)} text-xs px-2 py-1`}
              data-testid="badge-lead-status"
            >
              {getLeadStatusDisplay(displayData.leadStatus)}
            </Badge>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 w-6 p-0 text-red-400 hover:text-red-300 hover:bg-red-500/10"
              onClick={handleDelete}
              disabled={deleteMutation.isPending}
              data-testid={`button-delete-${displayData.vkUserId}`}
              title="Удалить контакт"
            >
              <Trash2 className="h-3 w-3" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="pt-0 space-y-2">
        <div className="text-xs text-blue-400/70 space-y-1">
          {displayData.city && (
            <div className="flex items-center space-x-2">
              <MapPin className="h-3 w-3" />
              <span>{displayData.city}{displayData.country && `, ${displayData.country}`}</span>
            </div>
          )}
          
          {displayData.lastMessageDate && (
            <div className="flex items-center space-x-2">
              <Clock className="h-3 w-3" />
              <span>Последнее сообщение {formatTimeAgo(displayData.lastMessageDate)}</span>
            </div>
          )}
          
          <div className="flex items-center space-x-2">
            <MessageCircle className="h-3 w-3" />
            <span>{displayData.messageCount || 0} сообщений</span>
          </div>
        </div>
        
        {/* Message Preview for message cards */}
        {message && (
          <div className="mt-2">
            <p className="text-xs text-gray-300 line-clamp-2 bg-black/30 p-2 rounded border-l-2 border-blue-500/30">
              {message.text}
            </p>
            {message.leadScore > 0 && (
              <div className="flex items-center justify-between mt-1">
                <span className="text-xs text-gray-400">AI Оценка:</span>
                <span className="text-xs font-medium text-yellow-400">
                  {message.leadScore}/100
                </span>
              </div>
            )}
            {!message?.isRead && (
              <Badge className="bg-red-500/20 text-red-400 border-red-500/30 text-xs mt-1">
                Новое
              </Badge>
            )}
          </div>
        )}
        
        {/* Business Information */}
        {(displayData.businessPotential || displayData.estimatedOrderValue) && (
          <div className="flex flex-wrap gap-1 mt-2">
            {displayData.businessPotential && (
              <Badge className={`${getPotentialBadgeColor(displayData.businessPotential)} text-xs`}>
                {getPotentialDisplay(displayData.businessPotential)}
              </Badge>
            )}
            {displayData.estimatedOrderValue && (
              <Badge className="text-xs bg-green-500/10 text-green-400 border-green-500/20">
                {displayData.estimatedOrderValue.toLocaleString()} ₽
              </Badge>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}