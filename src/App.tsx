import { useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { ChatWorkspace } from './components/ChatWorkspace';
import { DocsAndIntegrationView } from './components/DocsAndIntegrationView';
import type { PublicUser } from './types/chat';

export default function App() {
  // Keep session Bearer tokens strictly in JS/React memory (never localStorage).
  const [session, setSession] = useState<{ token: string; user: PublicUser } | null>(null);
  const [viewingPublicDocs, setViewingPublicDocs] = useState(false);

  if (session) {
    return (
      <ChatWorkspace
        token={session.token}
        currentUser={session.user}
        onSignOut={() => setSession(null)}
      />
    );
  }

  if (viewingPublicDocs) {
    return (
      <DocsAndIntegrationView
        mode="api"
        standalone
        onBackToAuth={() => setViewingPublicDocs(false)}
      />
    );
  }

  return (
    <AuthScreen
      onAuthenticated={(token, user) => setSession({ token, user })}
      onBrowseDocs={() => setViewingPublicDocs(true)}
    />
  );
}
