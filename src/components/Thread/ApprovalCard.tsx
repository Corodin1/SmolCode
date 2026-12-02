import { ShieldAlert } from 'lucide-react';
import type { ApprovalDecision, ApprovalRequest } from '../../shared/types';

interface ApprovalCardProps {
  request: ApprovalRequest;
  onDecision: (requestId: string, decision: ApprovalDecision) => void;
}

export function ApprovalCard({ request, onDecision }: ApprovalCardProps) {
  return (
    <div
      className="ag-approval-card"
      role="alertdialog"
      aria-label={request.title}
    >
      <div className="ag-approval-header">
        <span className="ag-approval-icon" aria-hidden="true">
          <ShieldAlert size={14} />
        </span>
        <span className="ag-approval-title">{request.title}</span>
        {request.reason && <span className="ag-approval-reason">{request.reason}</span>}
      </div>

      <pre className="mono ag-approval-command">{request.commandOrPath}</pre>

      <div className="ag-approval-actions">
        <button
          type="button"
          className="pressable ag-approval-allow"
          onClick={() => onDecision(request.id, 'allow-once')}
        >
          Allow once
        </button>

        <button
          type="button"
          className="pressable hover-surface ag-approval-session"
          onClick={() => onDecision(request.id, 'allow-session')}
        >
          Allow for session
        </button>

        <button
          type="button"
          className="pressable hover-surface ag-approval-deny"
          onClick={() => onDecision(request.id, 'deny')}
        >
          Deny
        </button>
      </div>
    </div>
  );
}
