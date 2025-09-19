import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { User, WholesaleClientWithUser, InsertWholesaleClient } from "@shared/schema";
import { 
  Building2, 
  Plus, 
  Search, 
  Filter, 
  Globe, 
  Mail, 
  Phone, 
  MapPin,
  Calendar,
  Edit,
  Trash2,
  Star,
  Building,
  Store,
  Factory
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import ClientDetailModal from "./client-detail-modal";

interface WholesaleClientsProps {
  currentUser: User | null;
}

// Helper function to get business type icon
function getBusinessTypeIcon(businessType: string | null) {
  switch (businessType) {
    case "retail":
      return <Store className="h-4 w-4" />;
    case "production":
      return <Factory className="h-4 w-4" />;
    case "distribution":
      return <Building className="h-4 w-4" />;
    default:
      return <Building2 className="h-4 w-4" />;
  }
}

// Helper function to get status color
function getStatusColor(status: string | null) {
  switch (status) {
    case "Действующие":
      return "bg-green-500/20 text-green-300 border-green-500/30";
    case "Потенциальные":
      return "bg-blue-500/20 text-blue-300 border-blue-500/30";
    default:
      return "bg-cyan-500/20 text-cyan-300 border-cyan-500/30";
  }
}

export default function WholesaleClients({ currentUser }: WholesaleClientsProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  
  // State for filters and search
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [regionFilter, setRegionFilter] = useState<string>("all");
  const [businessTypeFilter, setBusinessTypeFilter] = useState<string>("all");
  const [activeTab, setActiveTab] = useState<"Все" | "Действующие" | "Потенциальные">("Все");
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [selectedClient, setSelectedClient] = useState<WholesaleClientWithUser | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);

  // Fetch clients with simplified query key for better cache management
  const { data: allClients = [], isLoading } = useQuery<WholesaleClientWithUser[]>({
    queryKey: ["/api/clients"],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.append('limit', '100');
      
      const url = `/api/clients?${params.toString()}`;
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error('Failed to fetch clients');
      return res.json();
    },
    staleTime: 30000, // Cache for 30 seconds
  });

  // Create client mutation
  const createClientMutation = useMutation({
    mutationFn: async (clientData: InsertWholesaleClient) => {
      const response = await fetch("/api/clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(clientData),
      });
      if (!response.ok) throw new Error("Failed to create client");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
      toast({ title: "Клиент добавлен", description: "Новый клиент успешно добавлен в базу" });
      setIsCreateDialogOpen(false);
    },
    onError: () => {
      toast({ title: "Ошибка", description: "Не удалось добавить клиента", variant: "destructive" });
    },
  });

  // Delete client mutation
  const deleteClientMutation = useMutation({
    mutationFn: async (clientId: string) => {
      const response = await fetch(`/api/clients/${clientId}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error("Failed to delete client");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
      toast({ title: "Клиент удален", description: "Клиент успешно удален из базы" });
    },
    onError: () => {
      toast({ title: "Ошибка", description: "Не удалось удалить клиента", variant: "destructive" });
    },
  });

  // Delete all clients mutation
  const deleteAllClientsMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/clients", {
        method: "DELETE",
      });
      if (!response.ok) throw new Error("Failed to delete all clients");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/clients"] });
      toast({ title: "Все клиенты удалены", description: "Все клиенты успешно удалены из базы" });
    },
    onError: () => {
      toast({ title: "Ошибка", description: "Не удалось удалить всех клиентов", variant: "destructive" });
    },
  });

  // Client-side filtering for all filters to prevent caching issues
  const filteredClients = useMemo(() => {
    return allClients.filter((client) => {
      // Search filtering
      const matchesSearch = searchTerm === "" || 
        client.companyName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        client.contactEmail?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        client.website?.toLowerCase().includes(searchTerm.toLowerCase());

      // Status filtering based on active tab
      let matchesStatus = true;
      if (activeTab === 'Действующие') {
        matchesStatus = client.status === 'Действующие';
      } else if (activeTab === 'Потенциальные') {
        matchesStatus = client.status === 'Потенциальные';
      } else if (statusFilter !== 'all') {
        matchesStatus = client.status === statusFilter;
      }

      // Region filtering
      const matchesRegion = regionFilter === 'all' || client.region === regionFilter;
      
      // Business type filtering
      const matchesBusinessType = businessTypeFilter === 'all' || client.businessType === businessTypeFilter;
      
      return matchesSearch && matchesStatus && matchesRegion && matchesBusinessType;
    });
  }, [allClients, searchTerm, activeTab, statusFilter, regionFilter, businessTypeFilter]);

  // Get clients for current tab (without additional filters)
  const clients = useMemo(() => {
    return allClients.filter((client) => {
      if (activeTab === 'Действующие') {
        return client.status === 'Действующие';
      } else if (activeTab === 'Потенциальные') {
        return client.status === 'Потенциальные';
      }
      return true; // Show all for "Все" tab
    });
  }, [allClients, activeTab]);

  // Group all clients by status for stats (not filtered by tab)
  const clientStats = useMemo(() => {
    const stats = allClients.reduce((acc: Record<string, number>, client) => {
      const status = client.status || 'unknown';
      acc[status] = (acc[status] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);
    return stats;
  }, [allClients]);

  const handleCreateClient = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    
    const clientData: InsertWholesaleClient = {
      companyName: formData.get("companyName") as string,
      businessType: formData.get("businessType") as "brand" | "production" | "retail" | "distribution",
      website: formData.get("website") as string || null,
      contactEmail: formData.get("contactEmail") as string || null,
      contactPhone: formData.get("contactPhone") as string || null,
      region: formData.get("region") as string,
      companySize: (formData.get("companySize") as "small" | "medium" | "large") || undefined,
      status: formData.get("status") as "Потенциальные" | "Действующие",
      foundBy: "manual",
      notes: formData.get("notes") as string || null,
      addedBy: currentUser?.id || null,
    };
    
    createClientMutation.mutate(clientData);
  };

  const handleClientClick = (client: WholesaleClientWithUser) => {
    setSelectedClient(client);
    setIsDetailModalOpen(true);
  };

  const handleCloseDetailModal = () => {
    setIsDetailModalOpen(false);
    setSelectedClient(null);
  };

  const handleDeleteClient = (e: React.MouseEvent, clientId: string, clientName: string) => {
    e.stopPropagation(); // Prevent card click
    
    if (confirm(`Вы уверены, что хотите удалить клиента "${clientName}"? Это действие нельзя отменить.`)) {
      deleteClientMutation.mutate(clientId);
    }
  };

  const handleDeleteAllClients = () => {
    const clientCount = filteredClients.length;
    if (clientCount === 0) {
      toast({ title: "Нет клиентов", description: "База клиентов уже пуста", variant: "destructive" });
      return;
    }
    
    if (confirm(`Вы уверены, что хотите удалить ВСЕ ${clientCount} клиентов? Это действие нельзя отменить!`)) {
      deleteAllClientsMutation.mutate();
    }
  };

  return (
    <div className="h-full flex flex-col">
      {/* Header with search and filters */}
      <div className="p-4 border-b border-green-500/30">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center space-x-2">
            <Building2 className="h-5 w-5 text-green-400" />
            <h3 className="font-medium text-green-300">База клиентов</h3>
          </div>
          
          <div className="flex items-center space-x-2">
            <Button 
              variant="outline"
              className="h-6 px-1 text-xs bg-red-500/20 hover:bg-red-500/30 text-red-300 border-red-500/30"
              onClick={handleDeleteAllClients}
              disabled={deleteAllClientsMutation.isPending || filteredClients.length === 0}
              data-testid="button-delete-all-clients"
            >
              <Trash2 className="h-3 w-3" />
            </Button>
            
            <Dialog open={isCreateDialogOpen} onOpenChange={setIsCreateDialogOpen}>
              <DialogTrigger asChild>
                <Button 
                  className="h-6 px-1 text-xs bg-green-500/20 hover:bg-green-500/30 text-green-300 border-green-500/30"
                  data-testid="button-add-client"
                >
                  <Plus className="h-3 w-3" />
                </Button>
              </DialogTrigger>
            <DialogContent className="max-w-md bg-black/95 border-green-500/30">
              <DialogHeader>
                <DialogTitle className="text-green-300">Добавить клиента</DialogTitle>
              </DialogHeader>
              <form onSubmit={handleCreateClient} className="space-y-4">
                <div>
                  <Label htmlFor="companyName" className="text-green-300">Название компании *</Label>
                  <Input 
                    id="companyName" 
                    name="companyName" 
                    required 
                    className="bg-black/50 border-green-500/30 text-green-100"
                    data-testid="input-company-name"
                  />
                </div>
                
                <div>
                  <Label htmlFor="businessType" className="text-green-300">Тип бизнеса *</Label>
                  <Select name="businessType" required>
                    <SelectTrigger className="bg-black/50 border-green-500/30 text-green-100">
                      <SelectValue placeholder="Выберите тип" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="retail">Розничная торговля</SelectItem>
                      <SelectItem value="production">Производство</SelectItem>
                      <SelectItem value="distribution">Дистрибуция</SelectItem>
                      <SelectItem value="brand">Бренд</SelectItem>
                      <SelectItem value="other">Другое</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                
                <div>
                  <Label htmlFor="region" className="text-green-300">Регион *</Label>
                  <Select name="region" required>
                    <SelectTrigger className="bg-black/50 border-green-500/30 text-green-100">
                      <SelectValue placeholder="Выберите регион" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="moscow">Москва</SelectItem>
                      <SelectItem value="spb">Санкт-Петербург</SelectItem>
                      <SelectItem value="ekb">Екатеринбург</SelectItem>
                      <SelectItem value="nsk">Новосибирск</SelectItem>
                      <SelectItem value="kzn">Казань</SelectItem>
                      <SelectItem value="other">Другой</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                
                <div>
                  <Label htmlFor="status" className="text-green-300">Статус *</Label>
                  <Select name="status" required>
                    <SelectTrigger className="bg-black/50 border-green-500/30 text-green-100">
                      <SelectValue placeholder="Выберите статус" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Потенциальные">Потенциальные</SelectItem>
                      <SelectItem value="Действующие">Действующие</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                
                <div>
                  <Label htmlFor="website" className="text-green-300">Сайт</Label>
                  <Input 
                    id="website" 
                    name="website" 
                    type="url" 
                    placeholder="https://..."
                    className="bg-black/50 border-green-500/30 text-green-100"
                    data-testid="input-website"
                  />
                </div>
                
                <div>
                  <Label htmlFor="contactEmail" className="text-green-300">Email</Label>
                  <Input 
                    id="contactEmail" 
                    name="contactEmail" 
                    type="email" 
                    className="bg-black/50 border-green-500/30 text-green-100"
                    data-testid="input-contact-email"
                  />
                </div>
                
                <div>
                  <Label htmlFor="notes" className="text-green-300">Заметки</Label>
                  <Textarea 
                    id="notes" 
                    name="notes" 
                    className="bg-black/50 border-green-500/30 text-green-100"
                    rows={3}
                    data-testid="textarea-notes"
                  />
                </div>
                
                <Button 
                  type="submit" 
                  className="w-full bg-green-500 hover:bg-green-600 text-white"
                  disabled={createClientMutation.isPending}
                  data-testid="button-submit-client"
                >
                  {createClientMutation.isPending ? "Добавление..." : "Добавить клиента"}
                </Button>
              </form>
            </DialogContent>
          </Dialog>
          </div>
        </div>

        {/* Search */}
        <div className="relative mb-3">
          <Search className="h-4 w-4 absolute left-3 top-1/2 transform -translate-y-1/2 text-green-400" />
          <Input
            placeholder="Поиск по названию, email, сайту..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10 bg-black/50 border-green-500/30 text-green-100 placeholder-green-400/50"
            data-testid="input-search-clients"
          />
        </div>

        {/* Client Status Filter Tabs */}
        <div className="mb-3">
          <div className="flex space-x-2">
            <button
              onClick={() => setActiveTab('Все')}
              className={`px-3 py-1 text-xs rounded border ${
                activeTab === 'Все'
                  ? 'bg-green-500/20 text-green-300 border-green-500/30'
                  : 'bg-black/50 text-green-400/70 border-green-500/20 hover:bg-green-500/10'
              }`}
              data-testid="tab-all-clients"
            >
              Все ({allClients.length})
            </button>
            <button
              onClick={() => setActiveTab('Действующие')}
              className={`px-3 py-1 text-xs rounded border ${
                activeTab === 'Действующие'
                  ? 'bg-green-500/20 text-green-300 border-green-500/30'
                  : 'bg-black/50 text-green-400/70 border-green-500/20 hover:bg-green-500/10'
              }`}
              data-testid="tab-active-clients"
            >
              Действующие ({clientStats['Действующие'] || 0})
            </button>
            <button
              onClick={() => setActiveTab('Потенциальные')}
              className={`px-3 py-1 text-xs rounded border ${
                activeTab === 'Потенциальные'
                  ? 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                  : 'bg-black/50 text-blue-400/70 border-blue-500/20 hover:bg-blue-500/10'
              }`}
              data-testid="tab-potential-clients"
            >
              Потенциальные ({clientStats['Потенциальные'] || 0})
            </button>
          </div>
        </div>
      </div>

      {/* Client List */}
      <div className="flex-1 overflow-y-auto">
        {isLoading ? (
          <div className="p-4 text-center text-green-400">
            Загрузка клиентов...
          </div>
        ) : filteredClients.length === 0 ? (
          <div className="p-4 text-center">
            <Building2 className="h-12 w-12 text-green-400/50 mx-auto mb-2" />
            <p className="text-green-400/70 text-sm">
              {searchTerm ? "Клиенты не найдены" : 
               activeTab === 'Действующие' ? "Нет действующих клиентов" :
               activeTab === 'Потенциальные' ? "Нет потенциальных клиентов" : 
               "База клиентов пуста"}
            </p>
          </div>
        ) : (
          <div className="p-4 space-y-3">
            {filteredClients.map((client, index) => (
              <Card 
                key={client.id} 
                className={`bg-black/30 transition-colors cursor-pointer ${
                  client.status === 'Действующие' 
                    ? 'border-green-500/20 hover:border-green-500/40' 
                    : 'border-blue-500/20 hover:border-blue-500/40'
                }`}
                onClick={() => handleClientClick(client)}
                data-testid={`card-client-${client.id}`}
              >
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between min-w-0 gap-2">
                    <div className="flex items-center space-x-2 min-w-0 flex-1">
                      <div className={`min-w-[20px] h-5 flex items-center justify-center rounded text-xs font-mono flex-shrink-0 ${
                        client.status === 'Действующие' 
                          ? 'bg-green-500/20 text-green-300 border border-green-500/30'
                          : 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                      }`} title={client.status || undefined}>
                        {index + 1}
                      </div>
                      <div className="flex-shrink-0">
                        {getBusinessTypeIcon(client.businessType)}
                      </div>
                      <CardTitle className={`text-sm truncate min-w-0 ${
                        client.status === 'Действующие' ? 'text-green-300' : 'text-blue-300'
                      }`}>
                        {client.companyName}
                      </CardTitle>
                    </div>
                    <div className="flex items-center flex-shrink-0">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 w-6 p-0 text-red-400 hover:text-red-300 hover:bg-red-500/10 flex-shrink-0"
                        onClick={(e) => handleDeleteClient(e, client.id, client.companyName)}
                        disabled={deleteClientMutation.isPending}
                        data-testid={`button-delete-${client.id}`}
                        title="Удалить клиента"
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="pt-0 space-y-2">
                  <div className={`text-xs space-y-1 ${
                    client.status === 'Действующие' ? 'text-green-400/70' : 'text-blue-400/70'
                  }`}>
                    {client.contactEmail && (
                      <div className="flex items-center space-x-2">
                        <Mail className="h-3 w-3" />
                        <span>{client.contactEmail}</span>
                      </div>
                    )}
                    {client.website && (
                      <div className="flex items-center space-x-2">
                        <Globe className="h-3 w-3" />
                        <span className="truncate">{client.website}</span>
                      </div>
                    )}
                    <div className="flex items-center space-x-2">
                      <MapPin className="h-3 w-3" />
                      <span>{client.region} • {client.businessType}</span>
                    </div>
                    {client.createdAt && (
                      <div className="flex items-center space-x-2">
                        <Calendar className="h-3 w-3" />
                        <span>Добавлен {format(new Date(client.createdAt), "dd.MM.yyyy")}</span>
                      </div>
                    )}
                  </div>
                  
                  {client.aiTags && client.aiTags.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {client.aiTags.slice(0, 3).map((tag) => (
                        <Badge 
                          key={tag} 
                          variant="secondary" 
                          className={`text-xs border ${
                            client.status === 'Действующие' 
                              ? 'bg-green-500/10 text-green-400 border-green-500/20'
                              : 'bg-blue-500/10 text-blue-400 border-blue-500/20'
                          }`}
                        >
                          {tag}
                        </Badge>
                      ))}
                      {client.aiTags.length > 3 && (
                        <Badge 
                          variant="secondary" 
                          className={`text-xs border ${
                            client.status === 'Действующие' 
                              ? 'bg-green-500/10 text-green-400 border-green-500/20'
                              : 'bg-blue-500/10 text-blue-400 border-blue-500/20'
                          }`}
                        >
                          +{client.aiTags.length - 3}
                        </Badge>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
      
      {/* Client Detail Modal */}
      <ClientDetailModal 
        client={selectedClient}
        isOpen={isDetailModalOpen}
        onClose={handleCloseDetailModal}
      />
    </div>
  );
}