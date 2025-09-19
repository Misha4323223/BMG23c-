# Team Chat Application with AI Integration

## Overview
This is a real-time team chat application built with React and Express, designed for modern team communication. Its primary purpose is to facilitate seamless internal communication and integrate advanced AI capabilities for enhanced productivity and creativity. Key capabilities include real-time messaging, comprehensive file sharing, and AI-powered image generation and editing directly through chat commands. The application aims to provide a unified platform where team members can collaborate efficiently and leverage AI for assistance and automation in a user-friendly interface.

## User Preferences
Preferred communication style: Simple, everyday language (Russian).

## System Architecture

### Frontend
- **Framework**: React with TypeScript for robust, type-safe development.
- **Build Tool**: Vite for fast development and optimized production builds.
- **Routing**: Wouter for lightweight client-side navigation.
- **State Management**: TanStack Query for server state management, augmented by local React state for UI interactions and WebSocket state for real-time updates.
- **UI Components**: shadcn/ui (built on Radix UI) for accessible, pre-built components, styled with Tailwind CSS for utility-first responsive design.
- **UI/UX Design**: Component-based architecture with reusable chat components (Sidebar, MessageList, MessageInput). Features include drag-and-drop file upload, inline media display, and a responsive, mobile-first layout with a cyberpunk theme using CSS custom properties. Message containers use expanded width constraints (max-w-md sm:max-w-lg lg:max-w-4xl) for improved readability and content display. Image generation and editing are seamlessly integrated via smart command recognition for natural language commands.

### Backend
- **Server**: Express.js providing a RESTful API with modular routes for users and messages, and middleware for logging and error handling.
- **Real-time Communication**: WebSocket support for live messaging, including automatic reconnection and user presence tracking.
- **Database**: PostgreSQL for production storage, with Drizzle ORM for type-safe database interactions. It includes a robust schema for users and messages with file attachment support, automatic storage selection (PostgreSQL or in-memory fallback), and Drizzle migrations for schema versioning.
- **File Handling**: Multer middleware for Express for robust file upload handling.

### AI Integration
- **Smart Image Generation**: An intelligent system ("Art Workshop") allows the AI to decide when to generate images based on conversation context, automatically creating visuals (e.g., "эскиз", "изображение") after the AI "promises" them in the chat. This provides natural language control over image creation without explicit commands.
- **Sales Assistant Functionality**:
    - **Client Management**: Tools for adding, editing, and deleting client records with statuses and categorization.
    - **VK Integration**: Importing contacts and messages from VK, analyzing profiles, and automatically creating leads.
    - **VK Community Analysis**: Comprehensive analysis of user subscriptions, competitor identification, market gap analysis, and price comparison within VK communities.
    - **Commercial Proposal Generation**: AI-analyzed, personalized proposals with cost calculation and marketing materials.
    - **AI Sales Assistant**: Provides sales consultations, market analysis, negotiation strategies, and automates reporting.
    - **Web Research**: Automated data collection on companies, competitor analysis, market monitoring, and data verification.
    - **Analytics & Reporting**: Knowledge base, interaction history, and performance tracking.

## External Dependencies

### Core Technologies
- **Neon Database**: Serverless PostgreSQL database solution.
- **Qwen3-235B-A22B**: Flagship MoE AI model used for AI assistant features.
- **Google Gemini 2.0 Flash**: Advanced multimodal AI model for intelligent, context-aware image generation.

### UI Libraries
- **Radix UI**: Unstyled components for accessibility.
- **Lucide React**: Icon library.
- **Embla Carousel**: Touch-friendly carousel component.

### Development & Runtime
- **ESBuild**: Fast JavaScript bundler.
- **TypeScript**: For static type checking.
- **PostCSS**: CSS processing.
- **React Hook Form**: Form validation.
- **Date-fns**: Date utility library.
- **Zod**: Runtime type validation.
- **Class Variance Authority**: For creating component variants.
- **WebSocket (ws)**: Server-side WebSocket implementation.
- **Connect-pg-simple**: PostgreSQL session store for Express.