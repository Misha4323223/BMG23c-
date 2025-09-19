import { useState } from "react";
import { User } from "@shared/schema";
import { Brain, Cpu, Users, CheckSquare, X, Building2, MessageCircle, Eye, Globe, TrendingUp, LogOut, UserIcon } from "lucide-react";
import TeamMember from "./team-member";
import TaskPanel from "../tasks/task-panel";
import WholesaleClients from "./wholesale-clients";
import VkMonitoring from "./vk-monitoring";
import VkTemplateManager from "./vk-template-manager.tsx";
import WholesiteSettings from "./wholesite-settings";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { DesignModeSwitcher } from "@/components/design-mode-switcher";
import { CollapsibleConstructionTools } from "@/components/collapsible-construction-tools";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { useAuthQuery } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import newLogo from "@assets/BOOOMERANGS LOGO_1755704043468.png";

interface SidebarProps {
  users: User[];
  currentUser: User | null;
  onlineCount: number;
  isAiActive: boolean;
  onAiToggle: () => void;
  currentChatType: "general" | "private" | "design" | "wholesale";
  onClose?: () => void;
}


export default function Sidebar({ users, currentUser, onlineCount, isAiActive, onAiToggle, currentChatType, onClose }: SidebarProps) {
  const queryClient = useQueryClient();
  const { user: authUser, logout } = useAuthQuery();
  const { toast } = useToast();

  const handleLogout = async () => {
    try {
      await logout();
      toast({
        title: "Выход выполнен",
        description: "Вы успешно вышли из системы"
      });
    } catch (error) {
      toast({
        title: "Ошибка выхода",
        description: "Произошла ошибка при выходе из системы",
        variant: "destructive"
      });
    }
  };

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

  return (
    <>
      {/* Header */}
      <div className={`p-4 lg:p-6 border-b border-${colors.primary}/30 relative`}>
        {/* Mobile Close Button */}
        {onClose && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            className={`absolute top-2 right-2 lg:hidden text-${colors.text} hover:text-${colors.hover} hover:bg-${colors.bg} p-2`}
            data-testid="button-close-sidebar"
          >
            <X className="h-5 w-5" />
          </Button>
        )}
        
        <div className="flex flex-col items-center -mt-8 lg:-mt-12">
          <img 
            src={newLogo} 
            alt="BOOOMERANGS Logo" 
            className="w-32 lg:w-48 h-auto"
          />
          <div className="text-center -mt-4 lg:-mt-8">
            <h1 className="text-base lg:text-lg font-semibold neon-text" data-testid="text-app-title">
              BMGBRAND Chat
            </h1>
            {currentChatType === "general" && (
              <p className="text-xs text-green-400 mt-1">
                Общий чат
              </p>
            )}
            {currentChatType === "private" && (
              <p className="text-xs text-red-400 mt-1">
                Приватный чат с AI
              </p>
            )}
            {currentChatType === "design" && (
              <p className="text-xs text-purple-400 mt-1">
                Арт-цех
              </p>
            )}
            {currentChatType === "wholesale" && (
              <p className="text-xs text-orange-400 mt-1">
                Оптовый отдел с AI
              </p>
            )}
          </div>
        </div>
      </div>



      {/* Team and Tasks Tabs */}
      {currentChatType === "general" && (
        <div className="flex-1 overflow-y-auto">
          <Tabs defaultValue="team" className="h-full flex flex-col">
            <div className="px-4 pt-4">
              <TabsList className="grid w-full grid-cols-2 bg-black/50 border border-cyan-500/30">
                <TabsTrigger value="team" className="flex items-center space-x-2" data-testid="tab-team">
                  <Users className="h-4 w-4" />
                  <span>Команда</span>
                </TabsTrigger>
                <TabsTrigger value="tasks" className="flex items-center space-x-2" data-testid="tab-tasks">
                  <CheckSquare className="h-4 w-4" />
                  <span>Задачи</span>
                </TabsTrigger>
              </TabsList>
            </div>
            
            <TabsContent value="team" className="flex-1 overflow-y-auto mt-0">
              <div className="p-4">
                {(() => {
                  const onlineUsers = users.filter(user => user.isOnline);
                  return onlineUsers.length > 0 ? (
                    <>
                      <h3 className="text-sm font-medium text-cyan-400 uppercase tracking-wide mb-3" data-testid="text-team-header">
                        {onlineUsers.length === 1 ? 'Активный сотрудник' : 'Активные сотрудники'} ({onlineUsers.length})
                      </h3>
                      
                      <div className="space-y-2">
                        {onlineUsers.map((user) => (
                          <TeamMember
                            key={user.id}
                            user={user}
                            isCurrentUser={currentUser?.id === user.id}
                          />
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="text-center py-8">
                      <p className="text-sm text-gray-500" data-testid="text-no-users">
                        Нет активных участников
                      </p>
                    </div>
                  );
                })()}
              </div>
            </TabsContent>
            
            <TabsContent value="tasks" className="flex-1 overflow-y-auto mt-0">
              <div className="p-4">
                <TaskPanel 
                  users={users}
                  currentUser={currentUser}
                  chatType={currentChatType}
                />
              </div>
            </TabsContent>
          </Tabs>
        </div>
      )}


      {/* Design Workshop Tools */}
      {currentChatType === "design" && (
        <div className="flex-1 overflow-y-auto">
          {currentUser && (
            <DesignModeSwitcher 
              userId={currentUser.id} 
              onModeChange={(mode: string) => {
                // Invalidate design mode query to trigger header update
                queryClient.invalidateQueries({ queryKey: [`/api/design-mode/${currentUser.id}`] });
              }} 
            />
          )}
          <div className="p-4">
            <CollapsibleConstructionTools />
          </div>
        </div>
      )}



      {/* Wholesale Client Management */}
      {currentChatType === "wholesale" && (
        <div className="flex-1 overflow-y-auto">
          <Tabs defaultValue="clients" className="h-full flex flex-col">
            <div className="px-4 pt-4">
              <TabsList className="grid w-full grid-cols-4 bg-black/50 border border-orange-500/30">
                <TabsTrigger value="clients" className="flex items-center space-x-1 text-xs" data-testid="tab-wholesale-clients">
                  <Building2 className="h-3 w-3" />
                  <span>Клиенты</span>
                </TabsTrigger>
                <TabsTrigger value="vk" className="flex items-center space-x-1 text-xs" data-testid="tab-vk-monitoring">
                  <MessageCircle className="h-3 w-3" />
                  <span>VK</span>
                </TabsTrigger>
                <TabsTrigger value="templates" className="flex items-center space-x-1 text-xs" data-testid="tab-vk-templates">
                  <Eye className="h-3 w-3" />
                  <span>Шаблоны</span>
                </TabsTrigger>
                <TabsTrigger value="website" className="flex items-center space-x-1 text-xs" data-testid="tab-wholesite-settings">
                  <Globe className="h-3 w-3" />
                  <span>Сайт</span>
                </TabsTrigger>
              </TabsList>
            </div>
            
            <TabsContent value="clients" className="flex-1 overflow-y-auto mt-0">
              <WholesaleClients currentUser={currentUser} />
            </TabsContent>
            
            <TabsContent value="vk" className="flex-1 overflow-y-auto mt-0">
              <VkMonitoring currentUser={currentUser} />
            </TabsContent>
            
            <TabsContent value="templates" className="flex-1 overflow-y-auto mt-0">
              <VkTemplateManager currentUser={currentUser} />
            </TabsContent>
            
            <TabsContent value="website" className="flex-1 overflow-y-auto mt-0">
              <WholesiteSettings currentUser={currentUser} />
            </TabsContent>
          </Tabs>
        </div>
      )}

      {/* User Profile Section */}
      {authUser && (
        <div className={`border-t border-${colors.primary}/30 p-4 bg-black/30`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <div className={`w-8 h-8 rounded-full bg-gradient-to-br from-${colors.primary} to-${colors.text} flex items-center justify-center`}>
                <UserIcon className="w-4 h-4 text-white" />
              </div>
              <div className="flex-1 min-w-0">
                <p className={`text-sm font-medium text-${colors.text} truncate`} data-testid="text-user-name">
                  {authUser.displayName}
                </p>
                <p className={`text-xs text-${colors.text}/70 truncate`} data-testid="text-user-position">
                  {authUser.position || authUser.role}
                </p>
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleLogout}
              className={`text-${colors.text} hover:text-red-400 hover:bg-red-900/20 p-2`}
              title="Выйти из системы"
              data-testid="button-logout"
            >
              <LogOut className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
