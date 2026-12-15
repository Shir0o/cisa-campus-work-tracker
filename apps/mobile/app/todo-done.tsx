import { useEffect } from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../src/lib/AuthProvider';
import { requestWidgetTodoDone, todoDoneIdFrom } from '../src/lib/widgetTodoDone';

// `<scheme>://todo-done?id=<todoId>`: the Today widget's "Mark done" button
// (plugins/widgets/README.md). Hands the id to WidgetTodoDoneHandler, which
// checks it and makes the write, and lands on My Day. Signed out, nothing is
// queued and the root layout sends the user to login.
export default function TodoDone() {
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const { user, uid, role, isApproved } = useAuth();
  const todoId = todoDoneIdFrom(id);
  const signedIn = !!user && !!uid && !!role && isApproved;

  useEffect(() => {
    if (signedIn && todoId && uid) requestWidgetTodoDone(todoId, uid);
  }, [signedIn, todoId, uid]);

  return <Redirect href="/" />;
}
