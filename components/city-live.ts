'use client';
import { useEffect, useRef, useState } from 'react';
import { athensDay } from '@/lib/city-live-fields';
import { io } from 'socket.io-client';

const event = 'city-live';
function broadcast(topic = '*') {
  window.dispatchEvent(new CustomEvent(event, { detail: topic }));
}

export function useCityStream() {
  useEffect(() => {
    let stopped = false,
      retry: ReturnType<typeof setTimeout> | undefined,
      connected = false;
    const socket = io({ path: '/api/city/stream', autoConnect: false, reconnection: false, forceNew: true });
    const reconnect = () => {
      if (stopped || retry) return;
      retry = setTimeout(() => {
        retry = undefined;
        void start();
      }, 4000);
    };
    async function start() {
      try {
        const response = await fetch('/api/city/socket', { cache: 'no-store' });
        if (!response.ok) throw Error();
        if (!stopped) socket.connect();
      } catch {
        connected = true;
        reconnect();
      }
    }
    socket.on('connect', () => {
      if (connected) broadcast();
      connected = true;
    });
    socket.on('change', (topic: string) => broadcast(topic));
    socket.on('resume', () => broadcast());
    socket.on('disconnect', reconnect);
    socket.on('connect_error', reconnect);
    function resume() {
      if (!document.hidden) {
        broadcast();
        if (!socket.connected) reconnect();
      }
    }
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    let today = athensDay(new Date());
    const midnight = setInterval(() => {
      const day = athensDay(new Date());
      if (today !== day) {
        today = day;
        broadcast('day');
      }
    }, 15000);
    const fallback = setInterval(() => {
      if (!socket.connected && !document.hidden) broadcast();
    }, 60000);
    void start();
    return () => {
      stopped = true;
      socket.disconnect();
      clearTimeout(retry);
      clearInterval(fallback);
      clearInterval(midnight);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, []);
}

// Coalesce batches from one transaction. Revalidate the mounted resource only.
export function useCityLive(topics: string, refresh: () => void) {
  const current = useRef(refresh);
  current.current = refresh;
  useEffect(() => {
    const watched = new Set(topics.split(' '));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const receive = (e: Event) => {
      const topic = (e as CustomEvent<string>).detail;
      if (document.hidden || timer || (topic !== '*' && !watched.has(topic))) return;
      timer = setTimeout(() => {
        timer = undefined;
        current.current();
      }, 180);
    };
    window.addEventListener(event, receive);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(event, receive);
    };
  }, [topics]);
}
export function useLiveVersion(topics: string) {
  const [revision, tick] = useState(0);
  useCityLive(topics, () => tick((n) => n + 1));
  return revision;
}
