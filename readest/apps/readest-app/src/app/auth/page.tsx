'use client';
import clsx from 'clsx';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { md5 } from 'js-md5';
import { MdVisibility, MdVisibilityOff } from 'react-icons/md';

import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';
import { eventDispatcher } from '@/utils/event';
import { GrimmoryClient } from '@/services/grimmory/GrimmoryClient';
import { KOSyncClient } from '@/services/sync/KOSyncClient';

// 21.08: this app is "just a reading interface for Grimmory" — Grimmory
// (BookLore fork) is the single source of truth Sid alone manages, family
// accounts only ever interact with it through Readest. This replaces the
// previous Supabase/Readest-Cloud login screen entirely: one username +
// password (the person's existing Grimmory account) authenticates AND
// auto-configures both the Grimmory book connection and KOReader sync in
// one step, since both point at the same server with the same credentials.
const GRIMMORY_SERVER_URL = 'https://grimmory.sidounette.ch';

export default function AuthPage() {
  const _ = useTranslation();
  const router = useRouter();
  const { envConfig } = useEnv();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);

  const handleConnect = async () => {
    setIsConnecting(true);

    const grimmoryClient = new GrimmoryClient({
      serverUrl: GRIMMORY_SERVER_URL,
      username,
      password,
      enabled: true,
    });
    const grimmoryResult = await grimmoryClient.login();

    if (!grimmoryResult.success) {
      eventDispatcher.dispatch('toast', {
        message: _('Incorrect username or password.'),
        type: 'error',
      });
      setIsConnecting(false);
      return;
    }

    const kosyncConfig = {
      ...settings.kosync,
      serverUrl: `${GRIMMORY_SERVER_URL}/api/koreader`,
      username,
      password,
      userkey: md5(password),
      deviceName: settings.kosync.deviceName || 'Readest',
      enabled: true,
    };
    const kosyncClient = new KOSyncClient(kosyncConfig);
    const kosyncResult = await kosyncClient.connect(username, password);

    if (!kosyncResult.success) {
      // The main sign-in succeeded — don't block or expose the underlying
      // service name, just let the person retry from Settings later.
      console.warn('KOReader sync connection failed:', kosyncResult.message);
    }

    const newSettings = {
      ...settings,
      grimmory: {
        ...settings.grimmory,
        serverUrl: GRIMMORY_SERVER_URL,
        username,
        password,
        ...grimmoryResult.tokens,
        enabled: true,
      },
      kosync: kosyncResult.success ? kosyncConfig : settings.kosync,
      keepLogin: true,
    };
    setSettings(newSettings);
    await saveSettings(envConfig, newSettings);

    setIsConnecting(false);
    setPassword('');

    const redirectTo = new URLSearchParams(window.location.search).get('redirect');
    router.push(redirectTo ?? '/library');
  };

  return (
    <div
      className='bg-base-100 full-height inset-0 flex flex-col items-center justify-center'
      style={{ maxWidth: '420px', margin: 'auto', padding: '2rem' }}
    >
      <div className='mb-6 flex flex-col items-center text-center'>
        <div className='mb-4 flex h-24 w-24 items-center justify-center overflow-hidden rounded-full bg-white p-2.5 shadow-sm'>
          <Image
            src='/icon.png'
            alt='Boubou Books'
            width={96}
            height={96}
            priority
            draggable={false}
            className='h-full w-full object-contain select-none'
          />
        </div>
        <h1 className='mb-1 text-xl font-semibold'>{_('Sign in')}</h1>
        <p className='text-base-content/70 text-center text-sm'>
          {_('Sign in to access your library and pick up your reading where you left off.')}
        </p>
      </div>

      <form
        className='w-full space-y-4'
        onSubmit={(e) => {
          e.preventDefault();
          handleConnect();
        }}
      >
        <div className='space-y-1.5'>
          <label htmlFor='grimmory-username' className='block text-sm font-medium'>
            {_('Username')}
          </label>
          <input
            id='grimmory-username'
            type='text'
            placeholder={_('Your Username')}
            className='input input-bordered eink-bordered h-11 w-full text-sm focus:outline-none'
            spellCheck='false'
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete='username'
            autoFocus
          />
        </div>

        <div className='space-y-1.5'>
          <label htmlFor='grimmory-password' className='block text-sm font-medium'>
            {_('Password')}
          </label>
          <div className='relative'>
            <input
              id='grimmory-password'
              type={showPassword ? 'text' : 'password'}
              placeholder={_('Your Password')}
              className='input input-bordered eink-bordered h-11 w-full pr-10 text-sm focus:outline-none'
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete='current-password'
            />
            <button
              type='button'
              onClick={() => setShowPassword(!showPassword)}
              className='text-base-content/60 hover:text-base-content absolute inset-y-0 right-0 flex items-center px-3'
              aria-label={showPassword ? _('Hide password') : _('Show password')}
              tabIndex={-1}
            >
              {showPassword ? <MdVisibilityOff size={18} /> : <MdVisibility size={18} />}
            </button>
          </div>
        </div>

        <div className='flex justify-end pt-1'>
          <button
            type='submit'
            disabled={isConnecting || !username || !password}
            className={clsx(
              'btn btn-primary',
              'h-10 min-h-10 w-full rounded-lg border-0 text-sm font-medium',
              'focus-visible:ring-primary/40 focus-visible:outline-none focus-visible:ring-2',
              isConnecting && 'opacity-60',
            )}
          >
            {isConnecting ? (
              <span className='loading loading-spinner loading-sm' />
            ) : (
              _('Sign in')
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
