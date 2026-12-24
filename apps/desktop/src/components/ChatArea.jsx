import { useEffect, useRef } from 'react';
import { SUGGESTED_PROMPTS } from '../data/demoAssistant.js';
import { AssistantCore } from './AssistantCore.jsx';
import { TaskPlanCard } from './TaskPlanCard.jsx';

export function ChatArea({
  assistantName,
  messages,
  status,
  inputValue,
  reducedMotion,
  shortcuts,
  onInputChange,
  onSendMessage,
  onSelectPrompt,
  onApproveStep,
  onDenyStep,
  onPauseTask,
  onResumeTask,
  onCancelTask,
}) {
  const resultsEndRef = useRef(null);
  const hasMessages = messages.length > 0;
  const isBusy = status === 'Thinking' || status === 'Responding';

  useEffect(() => {
    resultsEndRef.current?.scrollIntoView({
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
  }, [messages, status, reducedMotion]);

  function handleKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent?.isComposing) {
      event.preventDefault();
      onSendMessage();
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    onSendMessage();
  }

  // Group user instruction + resulting execution entry into unified Task Cards instead of chat bubbles
  const taskEntries = [];
  for (let i = 0; i < messages.length; i += 1) {
    const current = messages[i];
    if (current.role === 'user') {
      const next = messages[i + 1];
      if (next && next.role !== 'user') {
        taskEntries.push({
          id: `${current.id}-${next.id}`,
          command: current.content,
          commandTime: current.timestamp,
          execution: next,
        });
        i += 1;
      } else {
        taskEntries.push({
          id: current.id,
          command: current.content,
          commandTime: current.timestamp,
          execution: null,
        });
      }
    } else {
      taskEntries.push({
        id: current.id,
        command: null,
        commandTime: current.timestamp,
        execution: current,
      });
    }
  }

  return (
    <main className="workspace">
      <div className={`workspace__stage ${hasMessages ? 'workspace__stage--active' : ''}`}>
        <AssistantCore status={status} compact={hasMessages} reducedMotion={reducedMotion} />

        {!hasMessages ? (
          <section className="welcome-panel" aria-label="Command Center Ready">
            <h2 className="welcome-panel__title">{assistantName} Command Center</h2>
            <p className="welcome-panel__subtitle">
              Enter a direct instruction below (or press{' '}
              <code>{shortcuts?.inAppChordVoice || 'Tab+V'}</code> for Voice Mode).{' '}
              {assistantName} builds an action plan, enforces risk permissions, and verifies real
              execution.
            </p>

            <div className="prompt-chips">
              {SUGGESTED_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="prompt-chip"
                  onClick={() => onSelectPrompt(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </section>
        ) : (
          <section className="messages-scroll" aria-label="Task Execution Results">
            <div className="task-feed">
              {taskEntries.map((entry) => (
                <article key={entry.id} className="task-entry-card">
                  {entry.command && (
                    <div className="task-entry-card__cmd">
                      <span className="task-entry-card__prompt-badge">Command</span>
                      <span className="task-entry-card__cmd-text">{entry.command}</span>
                      <span className="task-entry-card__time">{entry.commandTime}</span>
                    </div>
                  )}

                  {entry.execution && (
                    <div className="task-entry-card__result">
                      <p className="task-entry-card__status-text">{entry.execution.content}</p>
                      {entry.execution.plan && (
                        <TaskPlanCard
                          messageId={entry.execution.id}
                          plan={entry.execution.plan}
                          onApproveStep={onApproveStep}
                          onDenyStep={onDenyStep}
                          onPauseTask={onPauseTask}
                          onResumeTask={onResumeTask}
                          onCancelTask={onCancelTask}
                        />
                      )}
                    </div>
                  )}
                </article>
              ))}

              {isBusy && (
                <article className="task-entry-card task-entry-card--busy">
                  <div className="task-entry-card__result">
                    <span className="typing-dots" aria-label={`${assistantName} is ${status}`}>
                      <span />
                      <span />
                      <span />
                    </span>
                    <span className="task-entry-card__busy-text">
                      {status === 'Thinking'
                        ? 'Planning validated workflow...'
                        : 'Executing authorized Windows actions...'}
                    </span>
                  </div>
                </article>
              )}

              <div ref={resultsEndRef} />
            </div>
          </section>
        )}
      </div>

      <form className="composer" onSubmit={handleSubmit}>
        <div className="composer__box">
          <textarea
            className="composer__input"
            rows={1}
            value={inputValue}
            onChange={(event) => onInputChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={`Issue a task command to ${assistantName}... (e.g. "Open Instagram" or "Create a folder named College Projects on my Desktop")`}
            aria-label="Command input"
          />
          <button
            type="submit"
            className="send-btn"
            disabled={!inputValue.trim() || isBusy}
            aria-label="Run command"
          >
            <span>Execute</span>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      </form>
    </main>
  );
}
