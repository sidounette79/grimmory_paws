import clsx from 'clsx';
import React, { useMemo, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useEnv } from '@/context/EnvContext';
import { eventDispatcher } from '@/utils/event';
import { GrimmoryClient } from '@/services/grimmory/GrimmoryClient';
import SubPageHeader from '../SubPageHeader';
import { SectionTitle, SettingLabel } from '../primitives';
import { Toggle } from '@/components/primitives/toggle';

interface GrimmoryFormProps {
  onBack: () => void;
}

const GrimmoryForm: React.FC<GrimmoryFormProps> = ({ onBack }) => {
  const _ = useTranslation();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const { envConfig } = useEnv();

  const [url, setUrl] = useState(settings.grimmory.serverUrl || '');
  const [username, setUsername] = useState(settings.grimmory.username || '');
  const [password, setPassword] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);

  const isConfigured = useMemo(
    () => !!settings.grimmory.accessToken,
    [settings.grimmory.accessToken],
  );

  const handleConnect = async () => {
    setIsConnecting(true);
    const client = new GrimmoryClient({ ...settings.grimmory, serverUrl: url, username, password });
    const result = await client.login();

    if (result.success) {
      const grimmory = {
        ...settings.grimmory,
        serverUrl: url,
        username,
        password,
        ...result.tokens,
        enabled: true,
      };
      const newSettings = { ...settings, grimmory };
      setSettings(newSettings);
      await saveSettings(envConfig, newSettings);
    } else {
      eventDispatcher.dispatch('toast', {
        message: `${_('Failed to connect')}: ${result.message}`,
        type: 'error',
      });
    }
    setIsConnecting(false);
    setPassword('');
  };

  const handleDisconnect = async () => {
    const grimmory = {
      ...settings.grimmory,
      accessToken: '',
      refreshToken: '',
      tokenExpiresAt: 0,
      enabled: false,
    };
    const newSettings = { ...settings, grimmory };
    setSettings(newSettings);
    await saveSettings(envConfig, newSettings);
    setUsername('');
    eventDispatcher.dispatch('toast', { message: _('Disconnected'), type: 'info' });
  };

  const handleToggleEnabled = async () => {
    const grimmory = { ...settings.grimmory, enabled: !settings.grimmory.enabled };
    const newSettings = { ...settings, grimmory };
    setSettings(newSettings);
    await saveSettings(envConfig, newSettings);
  };

  const description: string = isConfigured
    ? _('Connected as {{userDisplayName}}', { userDisplayName: settings.grimmory.username })
    : _('Connect to your Nala Biblio server.');

  return (
    <div className='w-full'>
      <SubPageHeader
        parentLabel={_('Integrations')}
        currentLabel={_('Nala Biblio')}
        description={description}
        onBack={onBack}
      />

      {isConfigured ? (
        <div className='space-y-5'>
          <div className='card eink-bordered border-base-200 bg-base-100 overflow-hidden border'>
            <div className='divide-base-200 divide-y'>
              <label className='flex min-h-14 items-center justify-between px-4'>
                <SettingLabel>{_('Nala Biblio Connected')}</SettingLabel>
                <Toggle checked={settings.grimmory.enabled} onChange={handleToggleEnabled} />
              </label>
            </div>
          </div>

          <div className='flex justify-end'>
            <button
              type='button'
              onClick={handleDisconnect}
              className={clsx(
                'eink-bordered',
                'h-10 rounded-lg px-4 text-sm font-medium',
                'text-error hover:bg-error/10',
                'transition-colors duration-150',
                'focus-visible:ring-error/40 focus-visible:outline-none focus-visible:ring-2',
              )}
            >
              {_('Disconnect')}
            </button>
          </div>
        </div>
      ) : (
        <div className='space-y-5'>
          <form
            className='space-y-4'
            onSubmit={(e) => {
              e.preventDefault();
              handleConnect();
            }}
          >
            <div className='space-y-1.5'>
              <SectionTitle as='label' htmlFor='grimmory-server-url' className='block'>
                {_('Server URL')}
              </SectionTitle>
              <input
                id='grimmory-server-url'
                type='text'
                placeholder='https://grimmory.example.com'
                className='input input-bordered eink-bordered h-11 w-full text-sm focus:outline-none'
                spellCheck='false'
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>

            <div className='space-y-1.5'>
              <SectionTitle as='label' htmlFor='grimmory-username' className='block'>
                {_('Username')}
              </SectionTitle>
              <input
                id='grimmory-username'
                type='text'
                placeholder={_('Your Username')}
                className='input input-bordered eink-bordered h-11 w-full text-sm focus:outline-none'
                spellCheck='false'
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete='username'
              />
            </div>

            <div className='space-y-1.5'>
              <SectionTitle as='label' htmlFor='grimmory-password' className='block'>
                {_('Password')}
              </SectionTitle>
              <input
                id='grimmory-password'
                type='password'
                placeholder={_('Your Password')}
                className='input input-bordered eink-bordered h-11 w-full text-sm focus:outline-none'
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete='current-password'
              />
            </div>

            <div className='flex justify-end pt-1'>
              <button
                type='submit'
                disabled={isConnecting || !url || !username || !password}
                className={clsx(
                  'btn btn-primary',
                  'h-10 min-h-10 rounded-lg border-0 px-5 text-sm font-medium',
                  'focus-visible:ring-primary/40 focus-visible:outline-none focus-visible:ring-2',
                  isConnecting && 'opacity-60',
                )}
              >
                {isConnecting ? (
                  <span className='loading loading-spinner loading-sm' />
                ) : (
                  _('Connect')
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default GrimmoryForm;
