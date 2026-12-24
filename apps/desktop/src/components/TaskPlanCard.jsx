const STEP_STATUS_LABELS = {
  pending: 'Waiting',
  planning: 'Planning',
  awaiting_approval: 'Awaiting Approval',
  running: 'Executing',
  verifying: 'Verifying',
  executed: 'Completed',
  cancelled: 'Cancelled',
  denied: 'Denied',
  blocked: 'Blocked',
  rejected: 'Rejected',
  error: 'Failed',
};

function getExecutionStageLabel(step) {
  if (step.status === 'executed') {
    return step.result?.details?.verified || step.actionId === 'verify_file'
      ? 'Verified Result'
      : 'Executed Action';
  }
  if (step.status === 'awaiting_approval') {
    return 'Requires Confirmation';
  }
  if (step.status === 'running') {
    return 'Approved & Running';
  }
  if (step.status === 'verifying') {
    return 'Verifying';
  }
  if (step.status === 'pending') {
    return 'Planned Action';
  }
  return STEP_STATUS_LABELS[step.status] || step.status;
}

const CATEGORY_LABELS = {
  normal: 'Normal Action',
  financial: 'Financial App',
  authentication: 'Authentication / Login',
  high_impact: 'High-Impact Action',
};

function formatFileSize(bytes) {
  if (typeof bytes !== 'number') {
    return '';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getSensitivityNotice(step) {
  if (step.involvesMoney) {
    return 'Money or financial service involved. Personal AI Assistant never asks for or stores PINs, CVVs, or OTPs.';
  }
  if (step.involvesSensitiveAuth) {
    return 'Account authentication or security involved. Enter passwords or OTPs directly in the trusted application only.';
  }
  if (step.actionId === 'delete_file' || step.params?.overwrite) {
    return 'Destructive file operation involved. Existing file contents cannot be recovered automatically.';
  }
  return 'Permission confirmation required by your current Settings.';
}

export function TaskPlanCard({
  messageId,
  plan,
  onApproveStep,
  onDenyStep,
}) {
  const executedCount = plan.steps.filter((step) => step.status === 'executed').length;
  const totalCount = plan.steps.length;

  return (
    <div className="plan-card" aria-label="Task execution plan">
      <div className="plan-card__header">
        <div className="plan-card__title-group">
          <span className="plan-card__eyebrow">Task Execution Plan</span>
          <span className="plan-card__title">{plan.title}</span>
        </div>
        <span className="plan-card__progress">
          {executedCount}/{totalCount} completed
        </span>
      </div>

      {plan.generatedCodePreview && (
        <details className="code-preview">
          <summary className="code-preview__summary">
            Generated Code: {plan.generatedCodePreview.fileName}
          </summary>
          <pre className="code-preview__code">{plan.generatedCodePreview.content}</pre>
        </details>
      )}

      <ol className="plan-steps">
        {plan.steps.map((step, index) => {
          const isAwaiting = step.status === 'awaiting_approval';
          const listedItems = step.result?.details?.items;
          const readContent = step.result?.details?.content;
          const resultMessage = step.result?.message || '';
          const categoryLabel = CATEGORY_LABELS[step.permissionCategory] || step.permissionCategory;

          return (
            <li key={step.stepId} className={`step-item step-item--${step.status}`}>
              <div className="step-item__top">
                <div className="step-item__heading">
                  <span className="step-index">{index + 1}</span>
                  <span className="action-card__type">{step.actionId}</span>
                  <span className="step-item__label">{step.label}</span>
                </div>
                <div className="step-item__badges">
                  <span className="category-tag">{categoryLabel}</span>
                  <span className={`risk-tag risk-tag--${step.riskLevel}`}>
                    {step.riskLevel}
                  </span>
                  <span className={`action-badge action-badge--${step.status}`}>
                    {STEP_STATUS_LABELS[step.status] || step.status}
                  </span>
                </div>
              </div>

              <div className="step-item__meta">
                <span>Stage: {getExecutionStageLabel(step)}</span>
                <span>Permission: {step.permissionLevel}</span>
                {step.dependsOn.length > 0 && (
                  <span>Depends on: {step.dependsOn.join(', ')}</span>
                )}
              </div>

              {isAwaiting && (
                <div className="approval-summary" role="region" aria-label="Approval details">
                  <div className="approval-summary__row">
                    <span className="approval-summary__key">App / Account:</span>
                    <span className="approval-summary__val">
                      {step.targetDisplay || step.label}
                    </span>
                  </div>
                  <div className="approval-summary__row">
                    <span className="approval-summary__key">Action:</span>
                    <span className="approval-summary__val">{step.summary}</span>
                  </div>
                  <div className="approval-summary__notice">{getSensitivityNotice(step)}</div>
                </div>
              )}

              {resultMessage && !isAwaiting && (
                <div
                  className={`step-item__result ${
                    step.status === 'executed'
                      ? 'step-item__result--success'
                      : step.status === 'denied'
                        ? 'step-item__result--neutral'
                        : 'step-item__result--error'
                  }`}
                >
                  {resultMessage}
                </div>
              )}

              {Array.isArray(listedItems) && (
                <div className="folder-results">
                  {listedItems.length === 0 ? (
                    <div className="folder-results__empty">No matching files found.</div>
                  ) : (
                    <ul className="folder-results__list">
                      {listedItems.slice(0, 20).map((item) => (
                        <li key={item.name} className="folder-results__item">
                          <span className="folder-results__name">{item.name}</span>
                          <span className="folder-results__meta">
                            {item.type === 'folder' ? 'Folder' : formatFileSize(item.sizeBytes)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {typeof readContent === 'string' && (
                <pre className="code-preview__code">{readContent}</pre>
              )}

              {isAwaiting && (
                <div className="action-card__controls">
                  <button
                    type="button"
                    className="approve-btn"
                    onClick={() => onApproveStep(messageId, step.stepId)}
                  >
                    Approve & Continue
                  </button>
                  <button
                    type="button"
                    className="deny-btn"
                    onClick={() => onDenyStep(messageId, step.stepId)}
                  >
                    Deny
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
