import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Globe, Settings, RefreshCw, CheckCircle, AlertCircle, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { User } from "@shared/schema";

interface WholesiteSettingsProps {
  currentUser: User | null;
}

interface WholesiteCredentials {
  id: string;
  username: string;
  websiteUrl: string;
  isActive: boolean;
  loginStatus: "pending" | "success" | "failed" | "expired";
  lastLoginAttempt: string | null;
  lastSuccessfulLogin: string | null;
  errorMessage: string | null;
}

interface WholesiteStats {
  totalProducts: number;
  lastSync: string | null;
  connectionStatus: "connected" | "disconnected" | "error";
}

export default function WholesiteSettings({ currentUser }: WholesiteSettingsProps) {
  const [showSettings, setShowSettings] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [formData, setFormData] = useState({
    username: "",
    password: "",
    websiteUrl: "https://opt.booomerangs.ru"
  });
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Credentials Query
  const { data: credentials, isLoading: credentialsLoading } = useQuery<WholesiteCredentials[]>({
    queryKey: ['/api/wholesite/credentials'],
    enabled: !!currentUser,
  });

  // Stats Query 
  const { data: stats, isLoading: statsLoading } = useQuery<WholesiteStats>({
    queryKey: ['/api/wholesite/stats'],
    refetchInterval: 30000, // Refresh every 30 seconds
  });

  const currentCredentials = credentials?.[0]; // Assuming one set of credentials per user

  // Create/Update Credentials Mutation
  const saveCredentialsMutation = useMutation({
    mutationFn: async (credentialsData: { username: string; password: string; websiteUrl: string }) => {
      const method = currentCredentials ? 'PUT' : 'POST';
      const url = currentCredentials 
        ? `/api/wholesite/credentials/${currentCredentials.id}`
        : '/api/wholesite/credentials';
      
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentialsData),
      });
      
      if (!response.ok) throw new Error('Failed to save credentials');
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/wholesite/credentials'] });
      setShowSettings(false);
      setFormData({ username: "", password: "", websiteUrl: "https://opt.booomerangs.ru" });
      toast({
        title: "Учетные данные сохранены",
        description: "Настройки подключения к оптовому сайту обновлены",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Ошибка",
        description: error.message || "Не удалось сохранить учетные данные",
        variant: "destructive",
      });
    },
  });

  // Test Connection Mutation
  const testConnectionMutation = useMutation({
    mutationFn: async () => {
      if (!currentCredentials) throw new Error("No credentials found");
      
      const response = await fetch('/api/wholesite/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialsId: currentCredentials.id }),
      });
      
      if (!response.ok) throw new Error('Connection test failed');
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/wholesite/credentials'] });
      toast({
        title: "Подключение успешно",
        description: "Соединение с оптовым сайтом работает",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Ошибка подключения",
        description: error.message || "Не удалось подключиться к сайту",
        variant: "destructive",
      });
    },
  });

  // Manual Sync Mutation
  const syncMutation = useMutation({
    mutationFn: async () => {
      if (!currentCredentials) throw new Error("No credentials found");
      
      const response = await fetch('/api/wholesite/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          credentialsId: currentCredentials.id,
          syncType: "full_sync"
        }),
      });
      
      if (!response.ok) throw new Error('Failed to sync data');
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/wholesite/stats'] });
      toast({
        title: "Синхронизация запущена",
        description: "Обновление данных товаров начато",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Ошибка синхронизации",
        description: error.message || "Не удалось запустить синхронизацию",
        variant: "destructive",
      });
    },
  });

  const handleSaveCredentials = () => {
    if (!formData.username.trim() || !formData.password.trim()) {
      toast({
        title: "Ошибка",
        description: "Введите логин и пароль",
        variant: "destructive",
      });
      return;
    }
    
    saveCredentialsMutation.mutate(formData);
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "connected":
      case "success":
        return <Badge className="bg-green-500/20 text-green-300 border-green-500/30 text-xs px-1.5 py-0.5">Подключено</Badge>;
      case "error":
      case "failed":
        return <Badge className="bg-red-500/20 text-red-300 border-red-500/30 text-xs px-1.5 py-0.5">Ошибка</Badge>;
      case "expired":
        return <Badge className="bg-yellow-500/20 text-yellow-300 border-yellow-500/30 text-xs px-1.5 py-0.5">Истекло</Badge>;
      case "disconnected":
      default:
        return <Badge className="bg-gray-500/20 text-gray-300 border-gray-500/30 text-xs px-1.5 py-0.5">Не настроено</Badge>;
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "connected":
      case "success":
        return <CheckCircle className="h-3 w-3 text-green-300" />;
      case "error":
      case "failed":
      case "expired":
        return <AlertCircle className="h-3 w-3 text-red-300" />;
      default:
        return <AlertCircle className="h-3 w-3 text-gray-300" />;
    }
  };

  if (credentialsLoading || statsLoading) {
    return (
      <div className="p-4">
        <div className="text-orange-300 text-center">Загрузка настроек...</div>
      </div>
    );
  }

  if (showSettings) {
    return (
      <div className="p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-orange-100 flex items-center space-x-2">
            <Settings className="h-5 w-5" />
            <span>Настройки подключения</span>
          </h3>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowSettings(false)}
            className="text-orange-300 hover:text-orange-100"
          >
            Назад
          </Button>
        </div>

        <Card className="holographic border-orange-500/30">
          <CardHeader>
            <CardTitle className="text-orange-100">Учетные данные</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label htmlFor="websiteUrl" className="text-orange-200">URL сайта</Label>
              <Input
                id="websiteUrl"
                type="url"
                value={formData.websiteUrl}
                onChange={(e) => setFormData({...formData, websiteUrl: e.target.value})}
                placeholder="https://opt.booomerangs.ru"
                className="bg-black/50 border-orange-500/30 text-orange-100"
                data-testid="input-website-url"
              />
            </div>

            <div>
              <Label htmlFor="username" className="text-orange-200">Логин</Label>
              <Input
                id="username"
                type="text"
                value={formData.username}
                onChange={(e) => setFormData({...formData, username: e.target.value})}
                placeholder="Ваш логин"
                className="bg-black/50 border-orange-500/30 text-orange-100"
                data-testid="input-username"
              />
            </div>

            <div>
              <Label htmlFor="password" className="text-orange-200">Пароль</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  value={formData.password}
                  onChange={(e) => setFormData({...formData, password: e.target.value})}
                  placeholder="Ваш пароль"
                  className="bg-black/50 border-orange-500/30 text-orange-100 pr-10"
                  data-testid="input-password"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="absolute right-0 top-0 h-full px-3 hover:bg-transparent"
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
            </div>

            <div className="flex space-x-2">
              <Button
                onClick={handleSaveCredentials}
                disabled={saveCredentialsMutation.isPending}
                className="bg-orange-600 hover:bg-orange-700"
                data-testid="button-save-credentials"
              >
                {saveCredentialsMutation.isPending ? "Сохранение..." : "Сохранить"}
              </Button>
              
              {currentCredentials && (
                <Button
                  onClick={() => testConnectionMutation.mutate()}
                  disabled={testConnectionMutation.isPending}
                  variant="outline"
                  className="border-orange-500/30 text-orange-300 hover:bg-orange-500/10"
                  data-testid="button-test-connection"
                >
                  {testConnectionMutation.isPending ? "Проверка..." : "Проверить"}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-2 space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold text-orange-100 flex items-center space-x-1">
          <Globe className="h-4 w-4" />
          <span>Оптовый сайт</span>
        </h3>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setShowSettings(true)}
          className="text-orange-300 hover:text-orange-100 h-6 w-6 p-0"
          data-testid="button-open-settings"
        >
          <Settings className="h-3 w-3" />
        </Button>
      </div>

      {/* Connection Status */}
      <Card className="holographic border-orange-500/30">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm text-orange-100 flex items-center space-x-1">
            {getStatusIcon(stats?.connectionStatus || "disconnected")}
            <span>Статус подключения</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5 flex-1 min-w-0">
              <div className="flex items-center space-x-1">
                <div className="text-xs">
                  {getStatusBadge(stats?.connectionStatus || "disconnected")}
                </div>
                <span className="text-xs text-orange-200 truncate">
                  {currentCredentials?.websiteUrl || "Не настроено"}
                </span>
              </div>
              {currentCredentials?.errorMessage && (
                <p className="text-[10px] text-red-300 truncate">{currentCredentials.errorMessage}</p>
              )}
              {currentCredentials?.lastSuccessfulLogin && (
                <p className="text-[10px] text-orange-300">
                  Последний вход: {new Date(currentCredentials.lastSuccessfulLogin).toLocaleString('ru-RU')}
                </p>
              )}
            </div>
            
            {currentCredentials && (
              <Button
                onClick={() => syncMutation.mutate()}
                disabled={syncMutation.isPending}
                className="bg-orange-600 hover:bg-orange-700 h-6 px-2 ml-2 flex-shrink-0"
                data-testid="button-sync"
              >
                <RefreshCw className={`h-3 w-3 mr-1 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
                <span className="text-xs">{syncMutation.isPending ? "Синх..." : "Синх"}</span>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Statistics */}
      {stats && (
        <Card className="holographic border-orange-500/30">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-orange-100">Статистика</CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="grid grid-cols-2 gap-2">
              <div className="text-center">
                <div className="text-lg font-bold text-orange-300" data-testid="text-products-count">
                  {stats.totalProducts || 0}
                </div>
                <div className="text-xs text-orange-200">Товаров</div>
              </div>
              <div className="text-center">
                <div className="text-xs text-orange-300" data-testid="text-last-sync">
                  {stats.lastSync ? new Date(stats.lastSync).toLocaleString('ru-RU') : "Никогда"}
                </div>
                <div className="text-xs text-orange-200">Последняя синхронизация</div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {!currentCredentials && (
        <Card className="holographic border-orange-500/30">
          <CardContent className="pt-6">
            <div className="text-center space-y-2">
              <AlertCircle className="h-8 w-8 text-orange-400 mx-auto" />
              <p className="text-orange-200">Настройте подключение к оптовому сайту</p>
              <Button
                onClick={() => setShowSettings(true)}
                className="bg-orange-600 hover:bg-orange-700"
                data-testid="button-setup-connection"
              >
                Настроить подключение
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}