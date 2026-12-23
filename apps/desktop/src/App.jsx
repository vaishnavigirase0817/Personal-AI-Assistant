import { useEffect, useRef, useState } from 'react';
import { ChatArea } from './components/ChatArea.jsx';
import { SettingsModal } from './components/SettingsModal.jsx';
import { Sidebar } from './components/Sidebar.jsx';
import { TopBar } from './components/TopBar.jsx';
import {
  buildUnsupportedInstructionMessage,
  createConversation,
  createInitialConversations,
  formatTime,
} from './data/demoAssistant.js';
import {
  buildExecutionPlan,
  sanitizeUserMessageForDisplay,
} from './data/taskPlanner.js';
import './App.css';

function summarizePlanOutcome(plan) {
  const executed = plan.steps.filter((s) => s.status === 'executed');
  const failed = plan.steps.find(
    (s) => s.status === 'error' || s.status === 'rejected' || s.status === 'denied',
  );
  const awaiting = plan.steps.find((s) => s.status === 'awaiting_approval');

  if (awaiting) {
    return `Paused at step "${awaiting.label}" for your explicit approval.`;
  }

  if (failed) {
    return `Task incomplete (${executed.length}/${plan.steps.length} steps succeeded). Stopped because "${failed.label}" returned: ${
      failed.result?.message || failed.status
    }`;
  }

  if (executed.length === plan.steps.length && plan.steps.length > 0) {
    const details = executed
      .map((step) => step.result?.message)
      .filter(Boolean)
      .join(' ');
    return `Completed all ${plan.steps.length} step${plan.steps.length === 1 ? '' : 's'}. ${details}`.trim();
  }

  return plan.summary;
}

function shouldRequireStepApproval(step, permissions) {
  if (step.requiresConfirmation) {
    return true;
  }
  if (step.permissionCategory !== 'normal') {
    return true;
  }
  if (step.settingsGroup === 'safeActions' && !permissions.allowSafeActions) {
    return true;
  }
  if (step.settingsGroup === 'workspaceFiles' && !permissions.allowWorkspaceFiles) {
    return true;
  }
  return false;
}

function App() {
  const [conversations, setConversations] = useState(() => createInitialConversations());
  const [activeConversationId, setActiveConversationId] = useState(() => conversations[0].id);
  const [inputValue, setInputValue] = useState('');
  const [status, setStatus] = useState('Idle');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [assistantName, setAssistantName] = useState('Personal AI');
  const [reducedMotion, setReducedMotion] = useState(false);
  const [permissions, setPermissions] = useState({
    allowSafeActions: true,
    allowWorkspaceFiles: true,
    requireConfirmationForFinancial: true,
    requireConfirmationForAuth: true,
    requireConfirmationForSensitive: true,
  });

  const timersRef = useRef([]);

  function clearPendingTimers() {
    timersRef.current.forEach((timerId) => clearTimeout(timerId));
    timersRef.current = [];
  }

  useEffect(() => {
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (desktopApi && typeof desktopApi.getPermissions === 'function') {
      desktopApi
        .getPermissions()
        .then((policy) => {
          if (policy && typeof policy === 'object') {
            setPermissions(policy);
          }
        })
        .catch(() => {
          // Keep default UI permission state if IPC unavailable
        });
    }
    return () => clearPendingTimers();
  }, []);

  const activeConversation =
    conversations.find((item) => item.id === activeConversationId) || conversations[0];

  const effectiveAssistantName = assistantName.trim() || 'Personal AI';

  function updatePlanInConversation(conversationId, messageId, updater) {
    setConversations((prev) =>
      prev.map((conv) => {
        if (conv.id !== conversationId) {
          return conv;
        }
        return {
          ...conv,
          messages: conv.messages.map((msg) => {
            if (msg.id !== messageId || !msg.plan) {
              return msg;
            }
            const nextPlan = updater(msg.plan);
            return {
              ...msg,
              content: summarizePlanOutcome(nextPlan),
              plan: nextPlan,
            };
          }),
        };
      }),
    );
  }

  async function runPlanSteps(conversationId, messageId, initialPlan, approvedStepId = null) {
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    let workingPlan = {
      ...initialPlan,
      steps: initialPlan.steps.map((step) => ({ ...step })),
    };

    setStatus('Responding');

    for (let i = 0; i < workingPlan.steps.length; i += 1) {
      const step = workingPlan.steps[i];
      if (step.status === 'executed' || step.status === 'denied' || step.status === 'blocked') {
        continue;
      }

      // Check dependencies before running this step
      const failedDep = step.dependsOn.find((depId) => {
        const depStep = workingPlan.steps.find((s) => s.stepId === depId);
        return !depStep || depStep.status !== 'executed';
      });

      if (failedDep) {
        workingPlan.steps[i] = {
          ...step,
          status: 'blocked',
          result: {
            ok: false,
            status: 'blocked',
            message: `Skipped because prerequisite "${failedDep}" did not complete.`,
          },
        };
        updatePlanInConversation(conversationId, messageId, () => workingPlan);
        continue;
      }

      const isExplicitlyApproved = approvedStepId === step.stepId;
      if (!isExplicitlyApproved && shouldRequireStepApproval(step, permissions)) {
        workingPlan.steps[i] = {
          ...step,
          status: 'awaiting_approval',
          result: {
            ok: false,
            status: 'awaiting_approval',
            message: step.requiresConfirmation
              ? 'High-impact action requires your explicit approval before execution.'
              : 'Permission for this category is disabled in Settings; approve to run once.',
          },
        };
        updatePlanInConversation(conversationId, messageId, () => workingPlan);
        setStatus('Idle');
        return;
      }

      workingPlan.steps[i] = {
        ...step,
        status: 'running',
        result: {
          ok: false,
          status: 'running',
          message: 'Executing via local Windows device agent...',
        },
      };
      updatePlanInConversation(conversationId, messageId, () => workingPlan);

      if (!desktopApi || typeof desktopApi.executeAction !== 'function') {
        workingPlan.steps[i] = {
          ...workingPlan.steps[i],
          status: 'error',
          result: {
            ok: false,
            status: 'error',
            message:
              'Desktop device bridge (window.desktopAPI.executeAction) is unavailable outside Electron.',
          },
        };
        updatePlanInConversation(conversationId, messageId, () => workingPlan);
        continue;
      }

      const requestParams =
        isExplicitlyApproved && step.actionId === 'write_file'
          ? { ...step.params, overwrite: true }
          : step.params;

      let result;
      try {
        result = await desktopApi.executeAction({
          requestId: step.requestId,
          actionId: step.actionId,
          params: requestParams,
          userApproved: isExplicitlyApproved,
        });
      } catch (error) {
        result = {
          ok: false,
          status: 'error',
          message: `IPC execution failed: ${error.message}`,
        };
      }

      if (result?.status === 'confirmation_required') {
        workingPlan.steps[i] = {
          ...workingPlan.steps[i],
          params:
            step.actionId === 'write_file'
              ? { ...step.params, overwrite: true }
              : step.params,
          status: 'awaiting_approval',
          result,
        };
        updatePlanInConversation(conversationId, messageId, () => workingPlan);
        setStatus('Idle');
        return;
      }

      const nextStatus = result?.ok
        ? 'executed'
        : result?.status === 'denied' || result?.status === 'rejected'
          ? result.status
          : 'error';

      workingPlan.steps[i] = {
        ...workingPlan.steps[i],
        status: nextStatus,
        result,
      };
      updatePlanInConversation(conversationId, messageId, () => workingPlan);
    }

    setStatus('Idle');
  }

  function sendTextMessage(rawText) {
    const sanitizedText = sanitizeUserMessageForDisplay(rawText).trim();
    if (!sanitizedText || status === 'Thinking' || status === 'Responding') {
      return;
    }

    const targetId = activeConversation.id;
    const timestamp = formatTime();

    const userMessage = {
      id: `msg-${Date.now()}-user`,
      role: 'user',
      content: sanitizedText,
      timestamp,
    };

    setConversations((prev) =>
      prev.map((conv) => {
        if (conv.id !== targetId) {
          return conv;
        }
        const shouldRename =
          conv.messages.length === 0 &&
          (conv.title === 'Current Session' || conv.title === 'New Session');
        return {
          ...conv,
          title: shouldRename
            ? sanitizedText.slice(0, 32) + (sanitizedText.length > 32 ? '…' : '')
            : conv.title,
          updatedAt: timestamp,
          messages: [...conv.messages, userMessage],
        };
      }),
    );

    setInputValue('');
    setStatus('Thinking');
    clearPendingTimers();

    const planTimer = setTimeout(() => {
      const planned = buildExecutionPlan(sanitizedText);
      const replyTime = formatTime();
      const assistantMessageId = `msg-${Date.now()}-assistant`;

      if (!planned || planned.kind === 'blocked') {
        const assistantMessage = {
          id: assistantMessageId,
          role: 'assistant',
          content: planned
            ? planned.summary
            : buildUnsupportedInstructionMessage(sanitizedText),
          plan: null,
          timestamp: replyTime,
        };

        setConversations((prev) =>
          prev.map((conv) =>
            conv.id === targetId
              ? {
                  ...conv,
                  updatedAt: replyTime,
                  messages: [...conv.messages, assistantMessage],
                }
              : conv,
          ),
        );
        setStatus('Idle');
        return;
      }

      const assistantMessage = {
        id: assistantMessageId,
        role: 'assistant',
        content: planned.summary,
        plan: planned,
        timestamp: replyTime,
      };

      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === targetId
            ? {
                ...conv,
                updatedAt: replyTime,
                messages: [...conv.messages, assistantMessage],
              }
            : conv,
        ),
      );

      runPlanSteps(targetId, assistantMessageId, planned);
    }, 320);

    timersRef.current.push(planTimer);
  }

  function handleApproveStep(messageId, stepId) {
    const conv = activeConversation;
    const targetMsg = conv.messages.find((m) => m.id === messageId);
    if (!targetMsg?.plan) {
      return;
    }
    runPlanSteps(conv.id, messageId, targetMsg.plan, stepId);
  }

  function handleDenyStep(messageId, stepId) {
    const conv = activeConversation;
    const targetMsg = conv.messages.find((m) => m.id === messageId);
    if (!targetMsg?.plan) {
      return;
    }

    const updatedSteps = targetMsg.plan.steps.map((step) => {
      if (step.stepId === stepId) {
        return {
          ...step,
          status: 'denied',
          result: {
            ok: false,
            status: 'denied',
            message: 'Action denied by user. Nothing was executed.',
          },
        };
      }
      if (step.dependsOn.includes(stepId) && step.status === 'pending') {
        return {
          ...step,
          status: 'blocked',
          result: {
            ok: false,
            status: 'blocked',
            message: `Skipped because prerequisite "${stepId}" was denied.`,
          },
        };
      }
      return step;
    });

    const nextPlan = { ...targetMsg.plan, steps: updatedSteps };
    updatePlanInConversation(conv.id, messageId, () => nextPlan);
  }

  async function handleUpdatePermissions(nextPermissions) {
    const enforced = {
      allowSafeActions: Boolean(nextPermissions.allowSafeActions),
      allowWorkspaceFiles: Boolean(nextPermissions.allowWorkspaceFiles),
      requireConfirmationForFinancial: true,
      requireConfirmationForAuth: true,
      requireConfirmationForSensitive: true,
    };
    setPermissions(enforced);

    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (desktopApi && typeof desktopApi.updatePermissions === 'function') {
      try {
        const saved = await desktopApi.updatePermissions(enforced);
        if (saved && typeof saved === 'object') {
          setPermissions(saved);
        }
      } catch {
        // Keep local state if IPC unavailable
      }
    }
  }

  function handleNewConversation() {
    clearPendingTimers();
    setStatus('Idle');
    const fresh = createConversation('New Session', []);
    setConversations((prev) => [fresh, ...prev]);
    setActiveConversationId(fresh.id);
    setInputValue('');
  }

  function handleSelectConversation(id) {
    if (id === activeConversation.id) {
      return;
    }
    clearPendingTimers();
    setStatus('Idle');
    setActiveConversationId(id);
  }

  function handleClearChat() {
    clearPendingTimers();
    setStatus('Idle');
    setConversations((prev) =>
      prev.map((conv) =>
        conv.id === activeConversation.id
          ? {
              ...conv,
              title: 'Current Session',
              updatedAt: formatTime(),
              messages: [],
            }
          : conv,
      ),
    );
  }

  return (
    <div className="app-shell">
      <div className="ambient-grid" aria-hidden="true" />

      <Sidebar
        assistantName={effectiveAssistantName}
        conversations={conversations}
        activeConversationId={activeConversation.id}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
        onNewConversation={handleNewConversation}
        onSelectConversation={handleSelectConversation}
        onOpenSettings={() => setIsSettingsOpen(true)}
      />

      <div className="main-column">
        <TopBar
          conversationTitle={activeConversation.title}
          status={status}
          hasMessages={activeConversation.messages.length > 0}
          isSidebarCollapsed={isSidebarCollapsed}
          onToggleSidebar={() => setIsSidebarCollapsed((prev) => !prev)}
          onClearChat={handleClearChat}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />

        <ChatArea
          assistantName={effectiveAssistantName}
          messages={activeConversation.messages}
          status={status}
          inputValue={inputValue}
          reducedMotion={reducedMotion}
          onInputChange={setInputValue}
          onSendMessage={() => sendTextMessage(inputValue)}
          onSelectPrompt={(prompt) => sendTextMessage(prompt)}
          onApproveStep={handleApproveStep}
          onDenyStep={handleDenyStep}
        />
      </div>

      <SettingsModal
        isOpen={isSettingsOpen}
        assistantName={assistantName}
        status={status}
        reducedMotion={reducedMotion}
        permissions={permissions}
        onClose={() => setIsSettingsOpen(false)}
        onChangeAssistantName={setAssistantName}
        onChangeStatus={(nextStatus) => {
          clearPendingTimers();
          setStatus(nextStatus);
        }}
        onToggleReducedMotion={() => setReducedMotion((prev) => !prev)}
        onUpdatePermissions={handleUpdatePermissions}
        onClearChat={handleClearChat}
      />
    </div>
  );
}

export default App;
