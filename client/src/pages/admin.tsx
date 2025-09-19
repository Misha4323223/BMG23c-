import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Plus, Edit, Trash2, UserPlus, Users } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { insertUserSchema, type User } from "@shared/schema";

// Схема для формы создания/редактирования пользователя
const userFormSchema = insertUserSchema.extend({
  confirmPassword: z.string().min(6, "Подтверждение пароля должно быть не менее 6 символов")
}).refine((data) => data.password === data.confirmPassword, {
  message: "Пароли не совпадают",
  path: ["confirmPassword"]
});

type UserFormData = z.infer<typeof userFormSchema>;

export default function Admin() {
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [showForm, setShowForm] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Запрос списка пользователей
  const { data: users = [], isLoading } = useQuery<User[]>({
    queryKey: ["/api/users"],
  });

  // Форма
  const form = useForm<UserFormData>({
    resolver: zodResolver(userFormSchema),
    defaultValues: {
      username: "",
      password: "",
      confirmPassword: "",
      displayName: "",
      role: "",
      department: "",
      position: "",
      workPhone: "",
      workEmail: "",
      responsibilities: [],
      workingHours: "",
      personalNotes: "",
      communicationStyle: "standard",
      isActive: true
    }
  });

  // Мутация создания пользователя
  const createUserMutation = useMutation({
    mutationFn: async (userData: Omit<UserFormData, "confirmPassword">) => {
      return await apiRequest("/api/users", {
        method: "POST",
        body: JSON.stringify(userData)
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setShowForm(false);
      form.reset();
      toast({
        title: "Успех",
        description: "Пользователь успешно создан"
      });
    },
    onError: (error) => {
      toast({
        title: "Ошибка",
        description: error.message,
        variant: "destructive"
      });
    }
  });

  // Мутация обновления пользователя
  const updateUserMutation = useMutation({
    mutationFn: async (userData: Omit<UserFormData, "confirmPassword">) => {
      if (!editingUser) throw new Error("No user selected for editing");
      return await apiRequest(`/api/users/${editingUser.id}`, {
        method: "PUT",
        body: JSON.stringify(userData)
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setShowForm(false);
      setEditingUser(null);
      form.reset();
      toast({
        title: "Успех",
        description: "Пользователь успешно обновлен"
      });
    },
    onError: (error) => {
      toast({
        title: "Ошибка",
        description: error.message,
        variant: "destructive"
      });
    }
  });

  const handleSubmit = (data: UserFormData) => {
    const { confirmPassword, ...userData } = data;
    
    // Преобразуем responsibilities из строки в массив
    const processedData = {
      ...userData,
      responsibilities: userData.responsibilities || []
    };

    // Используем правильную мутацию в зависимости от режима
    if (editingUser) {
      // Если редактируем, не отправляем пустой пароль
      if (!processedData.password) {
        delete processedData.password;
      }
      updateUserMutation.mutate(processedData);
    } else {
      // Создание нового пользователя
      createUserMutation.mutate(processedData);
    }
  };

  const handleEdit = (user: User) => {
    setEditingUser(user);
    form.reset({
      username: user.username,
      password: "", // Не заполняем пароль при редактировании
      confirmPassword: "",
      displayName: user.displayName,
      role: user.role,
      department: user.department || "",
      position: user.position || "",
      workPhone: user.workPhone || "",
      workEmail: user.workEmail || "",
      responsibilities: user.responsibilities || [],
      workingHours: user.workingHours || "",
      personalNotes: user.personalNotes || "",
      communicationStyle: (user.communicationStyle as "formal" | "casual" | "standard") || "standard",
      isActive: user.isActive ?? true
    });
    setShowForm(true);
  };

  const handleCancelEdit = () => {
    setEditingUser(null);
    setShowForm(false);
    form.reset();
  };

  return (
    <div className="min-h-screen bg-black p-6">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-3xl font-bold bg-gradient-to-r from-cyan-400 to-purple-600 bg-clip-text text-transparent">
              Управление сотрудниками BOOOMERANGS
            </h1>
            <p className="text-cyan-300 mt-2">
              Создание и управление учетными записями команды
            </p>
          </div>
          <Button
            onClick={() => {
              setEditingUser(null);
              setShowForm(true);
              form.reset();
            }}
            className="bg-gradient-to-r from-cyan-500 to-purple-600 hover:from-cyan-600 hover:to-purple-700"
            data-testid="button-add-user"
          >
            <UserPlus className="w-4 h-4 mr-2" />
            Добавить сотрудника
          </Button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Форма создания/редактирования */}
          {showForm && (
            <div className="lg:col-span-2">
              <Card className="bg-black/80 backdrop-blur-sm border-cyan-500/30">
                <CardHeader>
                  <CardTitle className="text-cyan-400">
                    {editingUser ? "Редактировать сотрудника" : "Добавить нового сотрудника"}
                  </CardTitle>
                  <CardDescription>
                    {editingUser 
                      ? "Измените информацию о сотруднике"
                      : "Заполните информацию о сотруднике для создания учетной записи"
                    }
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Form {...form}>
                    <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <FormField
                          control={form.control}
                          name="username"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-cyan-300">Имя пользователя</FormLabel>
                              <FormControl>
                                <Input
                                  {...field}
                                  className="bg-black/50 border-cyan-500/30 text-white"
                                  data-testid="input-username"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="displayName"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-cyan-300">Полное имя</FormLabel>
                              <FormControl>
                                <Input
                                  {...field}
                                  className="bg-black/50 border-cyan-500/30 text-white"
                                  data-testid="input-display-name"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="password"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-cyan-300">Пароль</FormLabel>
                              <FormControl>
                                <Input
                                  {...field}
                                  type="password"
                                  className="bg-black/50 border-cyan-500/30 text-white"
                                  data-testid="input-password"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="confirmPassword"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-cyan-300">Подтверждение пароля</FormLabel>
                              <FormControl>
                                <Input
                                  {...field}
                                  type="password"
                                  className="bg-black/50 border-cyan-500/30 text-white"
                                  data-testid="input-confirm-password"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="role"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-cyan-300">Роль</FormLabel>
                              <FormControl>
                                <Input
                                  {...field}
                                  placeholder="Например: Дизайнер, Менеджер"
                                  className="bg-black/50 border-cyan-500/30 text-white"
                                  data-testid="input-role"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="department"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-cyan-300">Отдел</FormLabel>
                              <Select onValueChange={field.onChange} value={field.value}>
                                <FormControl>
                                  <SelectTrigger className="bg-black/50 border-cyan-500/30 text-white" data-testid="select-department">
                                    <SelectValue placeholder="Выберите отдел" />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                  <SelectItem value="Оптовый отдел">Оптовый отдел</SelectItem>
                                  <SelectItem value="Арт-цех">Арт-цех</SelectItem>
                                  <SelectItem value="Управление">Управление</SelectItem>
                                  <SelectItem value="Производство">Производство</SelectItem>
                                  <SelectItem value="Логистика">Логистика</SelectItem>
                                </SelectContent>
                              </Select>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="position"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-cyan-300">Должность</FormLabel>
                              <FormControl>
                                <Input
                                  {...field}
                                  value={field.value || ""}
                                  placeholder="Например: Старший менеджер"
                                  className="bg-black/50 border-cyan-500/30 text-white"
                                  data-testid="input-position"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="workPhone"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-cyan-300">Рабочий телефон</FormLabel>
                              <FormControl>
                                <Input
                                  {...field}
                                  value={field.value || ""}
                                  placeholder="+7 (XXX) XXX-XX-XX"
                                  className="bg-black/50 border-cyan-500/30 text-white"
                                  data-testid="input-work-phone"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="workEmail"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-cyan-300">Рабочая почта</FormLabel>
                              <FormControl>
                                <Input
                                  {...field}
                                  type="email"
                                  placeholder="name@booomerangs.com"
                                  className="bg-black/50 border-cyan-500/30 text-white"
                                  data-testid="input-work-email"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="workingHours"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-cyan-300">Рабочие часы</FormLabel>
                              <FormControl>
                                <Input
                                  {...field}
                                  value={field.value || ""}
                                  placeholder="Например: 9:00-18:00"
                                  className="bg-black/50 border-cyan-500/30 text-white"
                                  data-testid="input-working-hours"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="communicationStyle"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-cyan-300">Стиль общения</FormLabel>
                              <Select onValueChange={field.onChange} value={field.value}>
                                <FormControl>
                                  <SelectTrigger className="bg-black/50 border-cyan-500/30 text-white" data-testid="select-communication-style">
                                    <SelectValue />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                  <SelectItem value="formal">Формальный</SelectItem>
                                  <SelectItem value="standard">Стандартный</SelectItem>
                                  <SelectItem value="casual">Неформальный</SelectItem>
                                </SelectContent>
                              </Select>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>

                      <FormField
                        control={form.control}
                        name="personalNotes"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-cyan-300">Заметки для AI</FormLabel>
                            <FormControl>
                              <Textarea
                                {...field}
                                value={field.value || ""}
                                placeholder="Дополнительная информация о сотруднике для персонализации общения с AI"
                                className="bg-black/50 border-cyan-500/30 text-white"
                                data-testid="textarea-personal-notes"
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <div className="flex space-x-2">
                        <Button
                          type="submit"
                          disabled={createUserMutation.isPending || updateUserMutation.isPending}
                          className="bg-gradient-to-r from-cyan-500 to-purple-600 hover:from-cyan-600 hover:to-purple-700"
                          data-testid="button-save-user"
                        >
                          {(createUserMutation.isPending || updateUserMutation.isPending) ? "Сохранение..." : (editingUser ? "Обновить" : "Создать")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={handleCancelEdit}
                          className="border-cyan-500/30 text-cyan-400 hover:bg-cyan-900/20"
                          data-testid="button-cancel-edit"
                        >
                          Отмена
                        </Button>
                      </div>
                    </form>
                  </Form>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Список пользователей */}
          <div className={showForm ? "lg:col-span-1" : "lg:col-span-3"}>
            <Card className="bg-black/80 backdrop-blur-sm border-cyan-500/30">
              <CardHeader>
                <CardTitle className="text-cyan-400 flex items-center">
                  <Users className="w-5 h-5 mr-2" />
                  Сотрудники ({users.length})
                </CardTitle>
              </CardHeader>
              <CardContent>
                {isLoading ? (
                  <div className="text-center text-cyan-400">Загрузка...</div>
                ) : users.length === 0 ? (
                  <div className="text-center text-cyan-400" data-testid="text-no-users">
                    Пока нет сотрудников
                  </div>
                ) : (
                  <div className="space-y-3">
                    {users.map((user) => (
                      <div
                        key={user.id}
                        className="flex items-center justify-between p-4 bg-black/30 rounded-lg border border-cyan-500/20"
                        data-testid={`user-card-${user.id}`}
                      >
                        <div className="flex-1">
                          <div className="flex items-center space-x-2">
                            <h3 className="font-medium text-cyan-300">{user.displayName}</h3>
                            <Badge variant="outline" className="text-xs border-cyan-500/30 text-cyan-400">
                              {user.role}
                            </Badge>
                            {!user.isActive && (
                              <Badge variant="destructive" className="text-xs">
                                Неактивен
                              </Badge>
                            )}
                          </div>
                          <p className="text-sm text-gray-400">{user.department} • {user.position}</p>
                          <p className="text-xs text-gray-500">@{user.username}</p>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleEdit(user)}
                          className="text-cyan-400 hover:bg-cyan-900/20"
                          data-testid={`button-edit-${user.id}`}
                        >
                          <Edit className="w-4 h-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}