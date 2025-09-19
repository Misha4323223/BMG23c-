import { Switch, Route } from "wouter";
import { useEffect } from "react";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import Chat from "@/pages/chat";
import Login from "@/pages/login";
import Admin from "@/pages/admin";
import { useAuthQuery } from "@/hooks/use-auth";

function ProtectedRoute({ component: Component, ...props }: { component: any; [key: string]: any }) {
  const { isAuthenticated, isLoading } = useAuthQuery();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <div className="text-cyan-400 text-xl">Загрузка...</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Login />;
  }

  return <Component {...props} />;
}

function Router() {
  return (
    <Switch>
      <Route path="/login" component={Login} />
      <Route path="/" component={() => <ProtectedRoute component={Chat} />} />
      <Route path="/chat" component={() => <ProtectedRoute component={Chat} />} />
      <Route path="/design" component={() => <ProtectedRoute component={Chat} initialChatType="design" />} />
      <Route path="/chat/design" component={() => <ProtectedRoute component={Chat} initialChatType="design" />} />
      <Route path="/private" component={() => <ProtectedRoute component={Chat} initialChatType="private" />} />
      <Route path="/chat/private" component={() => <ProtectedRoute component={Chat} initialChatType="private" />} />
      <Route path="/wholesale" component={() => <ProtectedRoute component={Chat} initialChatType="wholesale" />} />
      <Route path="/chat/wholesale" component={() => <ProtectedRoute component={Chat} initialChatType="wholesale" />} />
      <Route path="/admin" component={Admin} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  useEffect(() => {
    // Enable dark mode by default for cyberpunk theme
    document.documentElement.classList.add('dark');
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Router />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
