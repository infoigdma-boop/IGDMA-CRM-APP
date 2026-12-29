import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  MessageSquare,
  Receipt,
  Rocket,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Modal } from '../ui/Modal';
import { getEnabledAgencyMethods } from '../../services/paymentConfigService';
import type { CrmOrder, PaymentConfig } from '../../types/crm';

export interface OrderKickoffModalProps {
  open: boolean;
  order: CrmOrder | null;
  invoiceId?: string | null;
  chatRoomId?: string | null;
  depositAmount: number;
  depositPercent: number;
  paymentConfig: PaymentConfig;
  onClose: () => void;
  onGoToChat: (roomId: string) => void;
  onGoToFinance: () => void;
  onGoToDashboard: () => void;
}

export const OrderKickoffModal: React.FC<OrderKickoffModalProps> = ({
  open,
  order,
  invoiceId,
  chatRoomId,
  depositAmount,
  depositPercent,
  paymentConfig,
  onClose,
  onGoToChat,
  onGoToFinance,
  onGoToDashboard,
}) => {
  if (!order) return null;

  const isMonthly = order.billingCycle === 'monthly';
  const methods = getEnabledAgencyMethods(paymentConfig);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Order Placed Successfully"
      description={`Order ${order.orderNumber} is now registered in your client workspace.`}
    >
      <div className="space-y-4">
        {/* Fiverr-Style "Talk First, Then Close The Deal" Banner */}
        <div className="rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-gradient-to-br from-indigo-50/80 via-white to-blue-50/70 dark:from-indigo-950/40 dark:via-slate-900 dark:to-blue-950/30 p-4 space-y-2">
          <div className="flex items-center gap-2">
            <span className="p-1 rounded-lg bg-indigo-600 text-white shrink-0">
              <MessageSquare className="w-4 h-4" />
            </span>
            <div className="flex-1 min-w-0">
              <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-950 dark:text-indigo-200 flex items-center gap-1.5">
                <span>Talk First, Then Close The Deal</span>
                <span className="px-1.5 py-0.2 rounded text-[10px] bg-indigo-200 dark:bg-indigo-800 text-indigo-900 dark:text-indigo-100 font-semibold normal-case">
                  Fiverr / Upwork Style Flow
                </span>
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                We have automatically generated a dedicated direct chat room with your agency team. Discuss your requirements, brand assets, and delivery timeline first to align on expectations before closing the deal and starting execution!
              </p>
            </div>
          </div>
        </div>

        {/* Order Details Summary Card */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <span className="text-[10px] font-mono font-semibold uppercase text-slate-400">
                {order.orderNumber}
              </span>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {order.serviceName}
              </h3>
              {order.packageTier && (
                <span className="inline-block mt-0.5 px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  {order.packageTier} Tier
                </span>
              )}
            </div>
            <div className="text-right shrink-0">
              <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                ${order.priceUsd.toLocaleString()}
              </span>
              <span className="text-xs text-slate-500 ml-1">
                {isMonthly ? '/ month' : 'USD'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 p-2.5 space-y-1">
              <span className="text-[11px] text-slate-500 font-medium">Payment Schedule</span>
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                {isMonthly
                  ? 'Month 1: 50% Kickoff Deposit ($' + depositAmount.toLocaleString() + ')'
                  : depositPercent === 100
                    ? '100% Full Payment Focused'
                    : `Milestone Deposit (${depositPercent}%: $${depositAmount.toLocaleString()})`}
              </p>
              <p className="text-[10.5px] text-slate-500">
                {isMonthly
                  ? `Remaining $${(order.priceUsd - depositAmount).toLocaleString()} due after work delivered.`
                  : 'Accepted via ' + methods.join(', ')}
              </p>
            </div>

            <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 p-2.5 space-y-1">
              <span className="text-[11px] text-slate-500 font-medium">Delivery &amp; Tasks</span>
              <p className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                {order.deliveryDays > 0 ? `${order.deliveryDays}-day estimated delivery` : 'Ongoing Retainer'}
              </p>
              <p className="text-[10.5px] text-slate-500">
                Starter project blueprint tasks generated in your client dashboard.
              </p>
            </div>
          </div>

          {order.requirements && (
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950/40 p-2.5 text-xs text-slate-600 dark:text-slate-300">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block mb-0.5">
                Brief / Requirements Submitted:
              </span>
              <p className="line-clamp-2 text-[11px] whitespace-pre-line text-slate-500 dark:text-slate-400">
                {order.requirements}
              </p>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="space-y-2 pt-1">
          {chatRoomId ? (
            <button
              type="button"
              onClick={() => onGoToChat(chatRoomId)}
              className="w-full h-11 rounded-xl bg-accent hover:bg-accent-hover text-white text-xs font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-all"
            >
              <MessageSquare className="w-4 h-4" />
              <span>Go to Chat &amp; Talk with Team Now</span>
              <ArrowRight className="w-4 h-4 ml-1" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onGoToDashboard}
              className="w-full h-11 rounded-xl bg-accent hover:bg-accent-hover text-white text-xs font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-all"
            >
              <Rocket className="w-4 h-4" />
              <span>Go to Client Dashboard</span>
              <ArrowRight className="w-4 h-4 ml-1" />
            </button>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onGoToFinance}
              className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-1.5"
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>Pay Deposit / View Invoice</span>
            </button>
            <button
              type="button"
              onClick={onGoToDashboard}
              className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>View Client Dashboard</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
