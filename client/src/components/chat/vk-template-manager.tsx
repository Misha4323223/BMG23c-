import { useState } from "react";
import { User } from "@shared/schema";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { 
  Plus, 
  Edit3, 
  Trash2, 
  Save, 
  X, 
  FileText, 
  Hash,
  TrendingUp,
  Clock 
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue 
} from "@/components/ui/select";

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

interface VkTemplateManagerProps {
  currentUser: User | null;
}

const categories = [
  { value: 'greeting', label: 'Приветствие' },
  { value: 'follow_up', label: 'Повторное обращение' },
  { value: 'offer', label: 'Предложение' },
  { value: 'closing', label: 'Закрытие сделки' },
  { value: 'support', label: 'Поддержка' },
  { value: 'other', label: 'Другое' }
];

export default function VkTemplateManager({ currentUser }: VkTemplateManagerProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<VkMessageTemplate | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    content: '',
    category: 'greeting',
    tags: ''
  });

  // Load user's templates
  const { data: templates, isLoading } = useQuery<VkMessageTemplate[]>({
    queryKey: ['/api/vk/templates', currentUser?.id],
    enabled: !!currentUser,
  });

  // Create template mutation
  const createTemplateMutation = useMutation({
    mutationFn: async (templateData: any) => {
      const response = await fetch('/api/vk/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...templateData,
          userId: currentUser?.id,
          tags: templateData.tags ? templateData.tags.split(',').map((t: string) => t.trim()) : []
        }),
      });
      
      if (!response.ok) throw new Error('Failed to create template');
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: "Шаблон создан!",
        description: "Новый шаблон сообщения добавлен",
      });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/templates', currentUser?.id] });
      setIsCreateModalOpen(false);
      resetForm();
    },
    onError: () => {
      toast({
        title: "Ошибка",
        description: "Не удалось создать шаблон",
        variant: "destructive",
      });
    },
  });

  // Update template mutation
  const updateTemplateMutation = useMutation({
    mutationFn: async (templateData: any) => {
      const response = await fetch(`/api/vk/templates/${editingTemplate?.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...templateData,
          tags: templateData.tags ? templateData.tags.split(',').map((t: string) => t.trim()) : []
        }),
      });
      
      if (!response.ok) throw new Error('Failed to update template');
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: "Шаблон обновлен!",
        description: "Изменения сохранены",
      });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/templates', currentUser?.id] });
      setEditingTemplate(null);
      resetForm();
    },
    onError: () => {
      toast({
        title: "Ошибка",
        description: "Не удалось обновить шаблон",
        variant: "destructive",
      });
    },
  });

  // Delete template mutation
  const deleteTemplateMutation = useMutation({
    mutationFn: async (templateId: string) => {
      const response = await fetch(`/api/vk/templates/${templateId}`, {
        method: 'DELETE',
      });
      
      if (!response.ok) throw new Error('Failed to delete template');
    },
    onSuccess: () => {
      toast({
        title: "Шаблон удален",
        description: "Шаблон успешно удален",
      });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/templates', currentUser?.id] });
    },
    onError: () => {
      toast({
        title: "Ошибка",
        description: "Не удалось удалить шаблон",
        variant: "destructive",
      });
    },
  });

  const resetForm = () => {
    setFormData({
      name: '',
      content: '',
      category: 'greeting',
      tags: ''
    });
  };

  const handleCreateTemplate = () => {
    if (!formData.name.trim() || !formData.content.trim()) {
      toast({
        title: "Ошибка",
        description: "Заполните название и содержимое шаблона",
        variant: "destructive",
      });
      return;
    }
    
    createTemplateMutation.mutate(formData);
  };

  const handleUpdateTemplate = () => {
    if (!formData.name.trim() || !formData.content.trim()) {
      toast({
        title: "Ошибка",
        description: "Заполните название и содержимое шаблона",
        variant: "destructive",
      });
      return;
    }
    
    updateTemplateMutation.mutate(formData);
  };

  const handleEditTemplate = (template: VkMessageTemplate) => {
    setEditingTemplate(template);
    setFormData({
      name: template.name,
      content: template.content,
      category: template.category,
      tags: template.tags?.join(', ') || ''
    });
  };

  const handleDeleteTemplate = (templateId: string) => {
    if (window.confirm('Вы уверены, что хотите удалить этот шаблон?')) {
      deleteTemplateMutation.mutate(templateId);
    }
  };

  const getCategoryLabel = (category: string) => {
    return categories.find(c => c.value === category)?.label || category;
  };

  const getCategoryColor = (category: string) => {
    const colors: Record<string, string> = {
      greeting: 'bg-green-500/20 text-green-400',
      follow_up: 'bg-blue-500/20 text-blue-400',
      offer: 'bg-purple-500/20 text-purple-400',
      closing: 'bg-red-500/20 text-red-400',
      support: 'bg-yellow-500/20 text-yellow-400',
      other: 'bg-gray-500/20 text-gray-400',
    };
    return colors[category] || colors.other;
  };

  if (!currentUser) {
    return (
      <div className="p-4 text-center">
        <div className="text-orange-400">Необходима авторизация</div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="p-4 text-center">
        <div className="text-orange-400">Загрузка шаблонов...</div>
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-orange-400 uppercase tracking-wide">
          Шаблоны сообщений VK
        </h3>
        
        <Dialog open={isCreateModalOpen} onOpenChange={setIsCreateModalOpen}>
          <DialogTrigger asChild>
            <Button
              size="sm"
              className="bg-orange-500/20 text-orange-400 border-orange-500/30 hover:bg-orange-500/30"
              data-testid="button-create-template"
            >
              <Plus className="h-3 w-3 mr-1" />
              Создать
            </Button>
          </DialogTrigger>
          <DialogContent className="bg-black/95 border-orange-500/30 max-w-md">
            <DialogHeader>
              <DialogTitle className="text-orange-400">Новый шаблон</DialogTitle>
            </DialogHeader>
            
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="text-sm text-orange-400">Название</label>
                <Input
                  placeholder="Название шаблона..."
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="bg-black/20 border-orange-500/30 text-orange-300"
                  data-testid="input-template-name"
                />
              </div>
              
              <div className="space-y-2">
                <label className="text-sm text-orange-400">Категория</label>
                <Select 
                  value={formData.category} 
                  onValueChange={(value) => setFormData({ ...formData, category: value })}
                >
                  <SelectTrigger className="bg-black/20 border-orange-500/30 text-orange-300">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-black/90 border-orange-500/30">
                    {categories.map((category) => (
                      <SelectItem key={category.value} value={category.value}>
                        {category.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              
              <div className="space-y-2">
                <label className="text-sm text-orange-400">Содержимое</label>
                <Textarea
                  placeholder="Текст шаблона..."
                  value={formData.content}
                  onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                  className="bg-black/20 border-orange-500/30 text-orange-300 min-h-[100px]"
                  data-testid="input-template-content"
                />
              </div>
              
              <div className="space-y-2">
                <label className="text-sm text-orange-400">Теги (через запятую)</label>
                <Input
                  placeholder="продажи, скидки, акции..."
                  value={formData.tags}
                  onChange={(e) => setFormData({ ...formData, tags: e.target.value })}
                  className="bg-black/20 border-orange-500/30 text-orange-300"
                  data-testid="input-template-tags"
                />
              </div>
              
              <div className="flex justify-end space-x-2">
                <Button
                  variant="outline"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="border-orange-500/30 text-orange-400 hover:bg-orange-500/20"
                  data-testid="button-cancel-create"
                >
                  Отмена
                </Button>
                <Button
                  onClick={handleCreateTemplate}
                  disabled={createTemplateMutation.isPending}
                  className="bg-orange-500/20 text-orange-400 border-orange-500/30 hover:bg-orange-500/30"
                  data-testid="button-save-template"
                >
                  <Save className="h-3 w-3 mr-1" />
                  Сохранить
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Templates List */}
      <div className="space-y-3">
        {templates && templates.length > 0 ? (
          templates.map((template) => (
            <div
              key={template.id}
              className="bg-black/20 border border-orange-500/30 rounded-lg p-3 space-y-2"
              data-testid={`template-card-${template.id}`}
            >
              <div className="flex items-start justify-between">
                <div className="flex-1">
                  <div className="flex items-center space-x-2 mb-1">
                    <h4 className="font-medium text-orange-300 text-sm">{template.name}</h4>
                    <Badge className={`text-xs ${getCategoryColor(template.category)}`}>
                      {getCategoryLabel(template.category)}
                    </Badge>
                  </div>
                  
                  <p className="text-xs text-orange-400/70 mb-2 line-clamp-2">
                    {template.content}
                  </p>
                  
                  <div className="flex items-center space-x-3 text-xs text-orange-400/50">
                    <div className="flex items-center space-x-1">
                      <TrendingUp className="h-3 w-3" />
                      <span>{template.usageCount} раз</span>
                    </div>
                    <div className="flex items-center space-x-1">
                      <Clock className="h-3 w-3" />
                      <span>
                        {new Date(template.createdAt).toLocaleDateString('ru-RU')}
                      </span>
                    </div>
                  </div>
                  
                  {template.tags && template.tags.length > 0 && (
                    <div className="flex items-center space-x-1 mt-2">
                      <Hash className="h-3 w-3 text-orange-400/50" />
                      <div className="flex flex-wrap gap-1">
                        {template.tags.map((tag, index) => (
                          <span
                            key={index}
                            className="text-xs bg-orange-500/10 text-orange-400/70 px-1 rounded"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                
                <div className="flex items-center space-x-1 ml-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => handleEditTemplate(template)}
                    className="h-6 w-6 p-0 text-orange-400/70 hover:text-orange-400 hover:bg-orange-500/20"
                    data-testid={`button-edit-${template.id}`}
                  >
                    <Edit3 className="h-3 w-3" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => handleDeleteTemplate(template.id)}
                    className="h-6 w-6 p-0 text-red-400/70 hover:text-red-400 hover:bg-red-500/20"
                    data-testid={`button-delete-${template.id}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            </div>
          ))
        ) : (
          <div className="text-center py-8">
            <FileText className="h-12 w-12 text-orange-400/30 mx-auto mb-3" />
            <p className="text-sm text-orange-400/70" data-testid="text-no-templates">
              Пока нет шаблонов
            </p>
            <p className="text-xs text-orange-400/50 mt-1">
              Создайте первый шаблон для быстрой отправки сообщений
            </p>
          </div>
        )}
      </div>

      {/* Edit Template Modal */}
      {editingTemplate && (
        <Dialog open={!!editingTemplate} onOpenChange={() => setEditingTemplate(null)}>
          <DialogContent className="bg-black/95 border-orange-500/30 max-w-md">
            <DialogHeader>
              <DialogTitle className="text-orange-400">Редактировать шаблон</DialogTitle>
            </DialogHeader>
            
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="text-sm text-orange-400">Название</label>
                <Input
                  placeholder="Название шаблона..."
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="bg-black/20 border-orange-500/30 text-orange-300"
                  data-testid="input-edit-template-name"
                />
              </div>
              
              <div className="space-y-2">
                <label className="text-sm text-orange-400">Категория</label>
                <Select 
                  value={formData.category} 
                  onValueChange={(value) => setFormData({ ...formData, category: value })}
                >
                  <SelectTrigger className="bg-black/20 border-orange-500/30 text-orange-300">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-black/90 border-orange-500/30">
                    {categories.map((category) => (
                      <SelectItem key={category.value} value={category.value}>
                        {category.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              
              <div className="space-y-2">
                <label className="text-sm text-orange-400">Содержимое</label>
                <Textarea
                  placeholder="Текст шаблона..."
                  value={formData.content}
                  onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                  className="bg-black/20 border-orange-500/30 text-orange-300 min-h-[100px]"
                  data-testid="input-edit-template-content"
                />
              </div>
              
              <div className="space-y-2">
                <label className="text-sm text-orange-400">Теги (через запятую)</label>
                <Input
                  placeholder="продажи, скидки, акции..."
                  value={formData.tags}
                  onChange={(e) => setFormData({ ...formData, tags: e.target.value })}
                  className="bg-black/20 border-orange-500/30 text-orange-300"
                  data-testid="input-edit-template-tags"
                />
              </div>
              
              <div className="flex justify-end space-x-2">
                <Button
                  variant="outline"
                  onClick={() => setEditingTemplate(null)}
                  className="border-orange-500/30 text-orange-400 hover:bg-orange-500/20"
                  data-testid="button-cancel-edit"
                >
                  Отмена
                </Button>
                <Button
                  onClick={handleUpdateTemplate}
                  disabled={updateTemplateMutation.isPending}
                  className="bg-orange-500/20 text-orange-400 border-orange-500/30 hover:bg-orange-500/30"
                  data-testid="button-update-template"
                >
                  <Save className="h-3 w-3 mr-1" />
                  Обновить
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}