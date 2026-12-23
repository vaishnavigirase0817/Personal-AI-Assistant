import actionContractsData from '../../../../shared/actionContracts.json' with { type: 'json' };

export const ACTION_CONTRACTS = actionContractsData.actions;
export const ASSISTANT_STATUSES = ['Idle', 'Listening', 'Thinking', 'Responding'];

export const SUGGESTED_PROMPTS = [
  'Open my Downloads folder and show me the PDF files',
  'Open VS Code and write a Java program to check whether a number is prime',
  'Open PhonePe',
  'Sign in to GitHub',
];

export function formatTime(date = new Date()) {
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function createConversation(title = 'New Session', messages = []) {
  return {
    id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    updatedAt: formatTime(),
    messages,
  };
}

export function createInitialConversations() {
  return [
    createConversation('Current Session', []),
    createConversation('Permission Policy Guide', [
      {
        id: 'intro-1',
        role: 'user',
        content: 'How does the permission policy handle normal vs sensitive actions?',
        timestamp: '09:30',
      },
      {
        id: 'intro-2',
        role: 'assistant',
        content:
          'Normal tasks (opening VS Code, writing code, opening Downloads, searching the web) run directly when enabled. Financial apps (PhonePe, Google Pay), logins, file overwrites, file deletions, and payments always require your explicit per-action confirmation—and secrets like passwords, PINs, or OTPs are never collected or stored.',
        timestamp: '09:30',
      },
    ]),
  ];
}

export function buildUnsupportedInstructionMessage(userText) {
  return (
    `Could not build an executable device plan for "${userText.trim()}".\n\n` +
    'Supported categories:\n' +
    '• Normal (automatic): "Open VS Code and write a Java program for factorial", "Open Downloads"\n' +
    '• Financial (confirmation required): "Open PhonePe", "Open Google Pay"\n' +
    '• Authentication (confirmation required): "Sign in to GitHub", "Open Google account security"\n' +
    '• High-Impact (confirmation required): "Pay 500 to Rahul via PhonePe", "Delete PrimeCheck.java"'
  );
}
