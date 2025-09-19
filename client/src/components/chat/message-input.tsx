import { useState, useRef, useEffect } from "react";
import { User } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Paperclip, Bot, Smile, Send, X, FileText, Image, Video, Music, Search } from "lucide-react";

interface FileInfo {
  filename: string;
  originalName: string;
  size: number;
  mimetype: string;
  url: string;
}

interface MessageInputProps {
  onSendMessage: (content: string, userId?: string, isAiActive?: boolean, attachments?: FileInfo[], isDeepResearch?: boolean) => void;
  currentUser: User | null;
  isAiActive: boolean;
  currentChatType: "general" | "private" | "design" | "wholesale";
  externalMessage?: string;
  onMessageChange?: (message: string) => void;
}

export default function MessageInput({ onSendMessage, currentUser, isAiActive, currentChatType, externalMessage, onMessageChange }: MessageInputProps) {
  const [message, setMessage] = useState("");
  const [showAiSuggestion, setShowAiSuggestion] = useState(false);
  const [attachedFiles, setAttachedFiles] = useState<FileInfo[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isDeepResearch, setIsDeepResearch] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Синхронизация с внешним состоянием сообщения
  useEffect(() => {
    if (externalMessage !== undefined) {
      setMessage(externalMessage);
    }
  }, [externalMessage]);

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

  useEffect(() => {
    setShowAiSuggestion(message.includes("@ai"));
  }, [message]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    if ((message.trim() || attachedFiles.length > 0) && currentUser) {
      onSendMessage(message.trim(), undefined, isAiActive, attachedFiles, isDeepResearch);
      setMessage("");
      if (onMessageChange) {
        onMessageChange("");
      }
      setAttachedFiles([]);
      setIsDeepResearch(false); // Reset after sending
      
      // Reset textarea height
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
    }
  };

  const handleBrandAnalysis = () => {
    if (currentUser) {
      onSendMessage("@ai запусти полный анализ бренда BOOOMERANGS со всеми сайтами и VK группами", undefined, true, [], false);
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsUploading(true);
    try {
      const formData = new FormData();
      Array.from(files).forEach(file => {
        formData.append('files', file);
      });

      const response = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
      });

      if (response.ok) {
        const result = await response.json();
        setAttachedFiles(prev => [...prev, ...result.files]);
      } else {
        console.error('File upload failed');
      }
    } catch (error) {
      console.error('Error uploading files:', error);
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const removeFile = (index: number) => {
    setAttachedFiles(prev => prev.filter((_, i) => i !== index));
  };

  const getFileIcon = (mimetype: string) => {
    if (mimetype.startsWith('image/')) return <Image className="h-4 w-4" />;
    if (mimetype.startsWith('video/')) return <Video className="h-4 w-4" />;
    if (mimetype.startsWith('audio/')) return <Music className="h-4 w-4" />;
    return <FileText className="h-4 w-4" />;
  };

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newValue = e.target.value;
    setMessage(newValue);
    
    // Синхронизация с внешним состоянием
    if (onMessageChange) {
      onMessageChange(newValue);
    }
    
    // Auto-resize textarea
    const textarea = e.target;
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 128) + "px";
  };

  const insertAiMention = () => {
    const newMessage = message + (message ? " " : "") + "@ai ";
    setMessage(newMessage);
    if (onMessageChange) {
      onMessageChange(newMessage);
    }
    textareaRef.current?.focus();
  };

  return (
    <div className={`holographic border-t border-${colors.primary}/30 p-4`}>
      {/* Attached files preview */}
      {attachedFiles.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {attachedFiles.map((file, index) => (
            <div key={index} className={`flex items-center gap-2 bg-${colors.bg} border border-${colors.primary}/30 rounded-lg px-3 py-2 text-sm`}>
              {getFileIcon(file.mimetype)}
              <span className={`text-${colors.light} truncate max-w-32`}>{file.originalName}</span>
              <span className={`text-${colors.primary} text-xs`}>({formatFileSize(file.size)})</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => removeFile(index)}
                className={`h-4 w-4 p-0 text-${colors.text} hover:text-red-400`}
              >
                <X className="h-3 w-3" />
              </Button>
            </div>
          ))}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex items-end space-x-3">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.txt,.zip,.rar"
          onChange={handleFileSelect}
          className="hidden"
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => fileInputRef.current?.click()}
          disabled={isUploading}
          className={`flex-shrink-0 text-${colors.text} hover:text-${colors.hover} hover:bg-${colors.bg} disabled:opacity-50 p-2 lg:p-1.5 touch-manipulation`}
          title="Прикрепить файл"
          data-testid="button-attach"
        >
          <Paperclip className="h-6 w-6 lg:h-5 lg:w-5" />
        </Button>

        <div className="flex-1 relative">
          <div className="relative">
            <Textarea
              ref={textareaRef}
              value={message}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              placeholder={currentChatType === "private" ? "Сообщение AI..." : "Введите сообщение..."}
              className={`resize-none min-h-[52px] lg:min-h-[48px] max-h-32 pr-12 rounded-xl bg-gray-800/50 border-${colors.primary}/50 text-${colors.light} placeholder-${colors.text}/70 focus:border-${colors.text} focus:ring-2 focus:ring-${colors.text}/30 transition-all duration-200 text-base lg:text-sm`}
              rows={1}
              data-testid="input-message"
            />
            
            {showAiSuggestion && (
              <div 
                className={`absolute top-2 right-2 px-2 py-1 rounded-full text-xs font-medium transition-opacity neon-glow ${
                  isAiActive 
                    ? "bg-" + colors.primary + "/20 text-" + colors.light
                    : 'bg-red-500/20 text-red-300'
                }`}
                data-testid="text-ai-suggestion"
              >
                {isAiActive ? 'AI активирован' : 'AI отключен'}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between mt-2">
            <div className={`flex items-center space-x-2 text-xs text-${colors.primary}`}>
              <span className="hidden sm:inline">Shift + Enter для новой строки</span>
            </div>
            <div className="flex items-center space-x-1">
              {currentChatType === "general" && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={insertAiMention}
                  disabled={!isAiActive}
                  className={`p-2 lg:p-1.5 transition-colors touch-manipulation ${
                    isAiActive 
                      ? "text-" + colors.text + " hover:text-" + colors.hover + " hover:bg-" + colors.bg
                      : 'text-gray-500 cursor-not-allowed opacity-50'
                  }`}
                  title={isAiActive ? "Активировать ИИ" : "ИИ отключен"}
                  data-testid="button-ai"
                >
                  <Bot className="h-5 w-5 lg:h-4 lg:w-4" />
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setIsDeepResearch(!isDeepResearch)}
                className={`p-2 lg:p-1.5 transition-colors touch-manipulation ${
                  isDeepResearch 
                    ? 'text-purple-400 bg-purple-900/30 hover:text-purple-300 hover:bg-purple-900/40' 
                    : "text-" + colors.text + " hover:text-" + colors.hover + " hover:bg-" + colors.bg
                }`}
                title={isDeepResearch ? "Deep Research включен" : "Включить Deep Research"}
                data-testid="button-deep-research"
              >
                <Search className={`h-5 w-5 lg:h-4 lg:w-4 ${isDeepResearch ? 'animate-pulse' : ''}`} />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleBrandAnalysis}
                className={`p-2 lg:p-1.5 text-${colors.text} hover:text-${colors.hover} hover:bg-${colors.bg} transition-colors touch-manipulation`}
                title="Запустить анализ бренда BOOOMERANGS"
                data-testid="button-brand-analysis"
              >
                <Search className="h-5 w-5 lg:h-4 lg:w-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={`p-2 lg:p-1.5 text-${colors.text} hover:text-${colors.hover} hover:bg-${colors.bg} transition-colors touch-manipulation`}
                title="Эмодзи"
                data-testid="button-emoji"
              >
                <Smile className="h-5 w-5 lg:h-4 lg:w-4" />
              </Button>
            </div>
          </div>
        </div>

        <Button
          type="submit"
          disabled={(!message.trim() && attachedFiles.length === 0) || !currentUser || isUploading}
          className="cyber-button text-black p-3 lg:p-3 rounded-xl transition-all duration-200 flex-shrink-0 disabled:opacity-50 disabled:cursor-not-allowed touch-manipulation min-w-[48px] min-h-[48px]"
          title="Передать данные"
          data-testid="button-send"
        >
          <Send className="h-6 w-6 lg:h-5 lg:w-5" />
        </Button>
      </form>
    </div>
  );
}
