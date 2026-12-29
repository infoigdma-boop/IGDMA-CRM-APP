# IGDMA Agency CRM & Client Portal - Comprehensive Project Specification & Implementation Guide

This document records the complete functional specification, user prompts, business rules, architecture, and implementation details for the **IGDMA Agency CRM & Client Portal** application.

---

## 1. Project Overview
IGDMA Agency CRM is a full-stack enterprise client relationship management and digital agency services marketplace web application built with React, TypeScript, Tailwind CSS, and Firebase Firestore/Auth. It provides a complete end-to-end workflow for managing leads, deals, proposals, service orders, client projects, tasks, time logs, finance/invoicing, website audits, iChat messaging, and administrative controls.

---

## 2. Core User Requirements & Features

### A. Public Agency Landing & Authentication Page (`AuthPage.tsx`)
- **Services Showcase**: Displays all active agency services publicly on the landing/login page with pricing, turnaround times, and descriptions.
- **Google Authentication Popup**: Clicking any service or login triggers the Google OAuth popup login flow.
- **Website Audit Lead Capture**: Hero section feature allowing prospective clients to input their website URL and email address.
  - Automatically creates a client lead/account record in Firestore.
  - Dispatches an automated email and notification to the client.
  - Enables clients to track their audit status upon logging in.

### B. Professional Notification System (Upwork/Fiverr/Facebook Style)
- **Top Bell Dropdown & Notifications Page**: Real-time snapshot of notifications categorized by orders, team, announcements, chat, tasks, approvals, project updates, and finance.
- **Unread Counter & Quick Actions**: Unread badge count, "Mark all read" action, category filters ("All" vs "Unread"), and dismissal options.
- **Multi-Channel Delivery**:
  - In-app notification feed.
  - Browser push notifications (with request permission banner).
  - SMTP email notifications for critical activities.
- **Admin Notification Composer & Announcement Broadcaster**: Allows owners and admins to broadcast announcements and send role-targeted notifications across the agency.

### C. User Welcome & Login Emails
- When adding new team members or clients, the system dispatches a professional welcome email containing the login link: `https://igdma-agency-crm.ai.studio/`.

### D. Payment System & Agency Payment Rules
- **Supported Payment Gateways & Methods**:
  - Payoneer
  - Bank Transfer
  - Visa Card Transfer
- **Agency Payment Rules**:
  - **Monthly Retainer Services**: Month 1 requires **50% deposit before work kickoff** and **50% upon work completion**.
  - **All Other Services**: Prioritizes **Full Payment (100% upfront priority focus)** with optional milestone split options.

### E. Fiverr-Style "Talk First, Then Close The Deal" Order Kickoff & iChat
- When a client orders a service, instead of immediate forced payment, it launches the **"Talk First, Then Close The Deal"** workflow.
- Automatically creates a direct iChat room between the client and the agency team, posting a structured order kickoff summary so both parties can discuss project requirements before finalizing the invoice and payment.

### F. Client Dashboard & Top Metrics Strip
- Client and staff dashboard featuring top metrics cards (Active Projects, Open Tasks, Total Orders, Financial Overview).
- Real-time status tracking, deliverables summary, and quick navigation.

### G. Admin Proposals & Website Audit Review
- Admin dashboard includes a dedicated Website Audit review panel and a **Proposals** section with versioned proposal creation, sending, and email/notification updates.

### H. Logout / Sign Out Accessibility
- Prominent **Sign Out** button accessible from:
  1. The user profile menu dropdown in the Top Bar.
  2. The bottom of the desktop collapsible sidebar.
  3. The bottom of the mobile navigation drawer.

---

## 3. Technical Architecture & Stack

- **Frontend Framework**: React 18+ with Vite, TypeScript, and Tailwind CSS.
- **Icons**: Lucide React.
- **Backend & Database**: Firebase Firestore (NoSQL document store) with secure rules (`firestore.rules`).
- **Authentication**: Firebase Auth (Google Provider and Email/Password).
- **State Management**: React Context (`AuthContext`, `ThemeContext`, `SiteConfigContext`) with real-time Firestore `onSnapshot` listeners.

---

## 4. Summary of Completed Implementation Files
- `src/types/crm.ts`: TypeScript interfaces for CRM entities, notifications, orders, payments, proposals, and audits.
- `src/config/firebase.ts`: Firebase SDK initialization.
- `src/services/firestoreService.ts`: Firestore CRUD helpers.
- `src/services/paymentConfigService.ts`: Dual-tier payment rule calculation helpers.
- `src/services/ichatService.ts`: Real-time chat room and messaging service.
- `src/services/notificationService.ts`: Browser push, chime sound effects, and notification helpers.
- `src/pages/AuthPage.tsx`: Public landing page, services list, Google login, and website audit lead capture.
- `src/pages/DashboardPage.tsx`: Client & team dashboard with top metric strips.
- `src/components/layout/TopBar.tsx`: Top bar with notification bell dropdown and user profile menu.
- `src/components/layout/AppShell.tsx`: Responsive desktop sidebar and mobile drawer with sign-out buttons.
- `src/components/services/OrderKickoffModal.tsx`: Fiverr-style chat kickoff and order modal.
- `src/components/finance/PaymentMethodsRulesCard.tsx`: Payoneer, Bank, Visa settings and dual-tier payment rule configuration.
