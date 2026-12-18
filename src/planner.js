// planner.js = projects that live in the Planner app (planner.ahmedzia.ca).
//
// How it works:
//   - A to-do project with a `planner` field (a Planner project id) is a Planner project.
//   - Its tasks live in Planner's database (Convex), not here. We watch them live and tick
//     them there. Both apps share one Supabase sign-in, so the same access token works.
//   - The Convex library is only downloaded once a Planner project needs it.
//   - The project's own steps in this app are never deleted. Unlinking shows them again.

import { useEffect, useState } from 'react';

const REFUSED = { error: new Error('Planner refused the sign-in') };
import { connect, syncConfigured, useSync } from './sync.js';

const url = import.meta.env.VITE_CONVEX_URL;
const base = (import.meta.env.VITE_PLANNER_URL || 'https://planner.ahmedzia.ca').replace(/\/+$/, '');

// Is Planner set up in this copy of the app? (It also needs Supabase, for the sign-in.)
export const plannerConfigured = !!url && syncConfigured;

export const plannerLink = (id) => `${base}/?p=${encodeURIComponent(id)}`;

// One Convex connection per signed-in person. Signing in as someone else starts a new one.
// `authed` is false when Planner refused the token, so the list can say so instead of looking empty.
let client = null;
function connection(userId) {
  if (client?.userId === userId) return client;
  client?.ready.then(({ c }) => c.close()).catch(() => {});
  const entry = { userId, authed: null, watchers: new Set() };
  entry.ready = Promise.all([import('convex/browser'), import('convex/server'), connect()]).then(
    ([{ ConvexClient }, { makeFunctionReference: fn }, supabase]) => {
      const c = new ConvexClient(url);
      // A forced refresh can fail (offline, or Supabase already refreshed it); the current token may still be good.
      c.setAuth(
        async ({ forceRefreshToken }) => {
          if (forceRefreshToken) {
            const { data } = await supabase.auth.refreshSession().catch(() => ({ data: {} }));
            if (data.session) return data.session.access_token;
          }
          const { data } = await supabase.auth.getSession();
          return data.session?.access_token ?? null;
        },
        (ok) => {
          entry.authed = ok;
          entry.watchers.forEach((watch) => watch(ok));
        }
      );
      return { c, create: fn('link:create'), tasks: fn('link:tasks'), setStatus: fn('link:setStatus'), addTask: fn('link:addTask') };
    }
  );
  client = entry;
  return entry;
}

function signedIn(user) {
  if (!plannerConfigured || !user) throw new Error('Sign in to use Planner projects');
  return connection(user.id).ready;
}

// Make the Planner project. `tasks` ([{ id, title, done }]) are copied into it. Safe to retry.
export async function createPlannerProject(user, { id, name, tasks }) {
  const { c, create } = await signedIn(user);
  return c.mutation(create, { id, name, ...(tasks?.length ? { tasks } : {}) });
}

export async function setPlannerStatus(user, id, task, status) {
  const { c, setStatus } = await signedIn(user);
  return c.mutation(setStatus, { id, task, status });
}

export async function addPlannerTask(user, id, task, title) {
  const { c, addTask } = await signedIn(user);
  return c.mutation(addTask, { id, task, title });
}

// The live task list of one Planner project.
// Returns { data } (null = missing or not yours), { error }, or {} while loading.
// `refused` is true while Planner does not accept the sign-in.
export function usePlannerTasks(id) {
  const { user } = useSync();
  const [state, setState] = useState({});
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    if (!plannerConfigured || !user || !id) return;
    let dead = false;
    let stop = null;
    setState({});
    const entry = connection(user.id);
    const watch = (ok) => setRefused(!ok);
    entry.watchers.add(watch);
    setRefused(entry.authed === false);
    entry.ready
      .then(({ c, tasks }) => {
        if (!dead) stop = c.onUpdate(tasks, { id }, (data) => setState({ data }), (error) => setState({ error }));
      })
      .catch((error) => !dead && setState({ error }));
    return () => {
      dead = true;
      stop?.();
      entry.watchers.delete(watch);
    };
  }, [id, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return refused ? REFUSED : state;
}

// Done / total over every section.
export function plannerCount(data) {
  const tasks = data?.sections?.flatMap((section) => section.tasks) ?? [];
  return { done: tasks.filter((task) => task.status === 2).length, total: tasks.length };
}
