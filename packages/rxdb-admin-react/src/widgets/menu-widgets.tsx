import { TIMEZONE_REGIONS, buildTimezoneEntries, timeInZone } from '@aiao/rxdb-admin';
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger
} from '@ui-sdk/react/menu';
import { Check, Clock, Languages } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';
import { MENU_CONTENT_CLASS, MENU_GROUP_LABEL_CLASS, MENU_ITEM_CLASS } from '../menu-styles.js';

const TICK_MS = 30_000;

function localeLabel(locale: string): string {
  return new Intl.DisplayNames([locale], { type: 'language' }).of(locale) ?? locale;
}

/**
 * 语言切换：列出运行时的可用语言，选择后写入偏好。只有一种语言时不渲染。
 * @returns 下拉菜单元素。
 */
export function LanguageWidget(): ReactElement | null {
  const shell = useAdminShell();
  const t = useAdminText();
  const { app } = useAdminStore(shell.preferences);
  const locales = shell.i18n.availableLocales;
  if (locales.length < 2) return null;
  const current = app.locale || shell.i18n.locale;
  return (
    <Menu>
      <MenuTrigger
        className='btn btn-ghost btn-sm btn-square'
        aria-label={t('widget.language')}
        data-testid='admin-widget-language'
      >
        <Languages size={18} />
      </MenuTrigger>
      <MenuContent align='end' className={`${MENU_CONTENT_CLASS} w-48`}>
        <MenuRadioGroup
          aria-label={t('widget.language')}
          value={current}
          onValueChange={locale => shell.preferences.setPath('app.locale', locale)}
        >
          {locales.map(locale => (
            <MenuRadioItem key={locale} value={locale} closeOnSelect className={MENU_ITEM_CLASS}>
              {localeLabel(locale)}
              <MenuItemIndicator>
                <Check size={14} />
              </MenuItemIndicator>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

/**
 * 时区切换：按地理分组列出常用时区、各自当前时间与 UTC 偏移。
 * @returns 下拉菜单元素。
 */
export function TimezoneWidget(): ReactElement {
  const shell = useAdminShell();
  const t = useAdminText();
  const current = useAdminStore(shell.timezone);
  const { app } = useAdminStore(shell.preferences);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const entries = useMemo(() => buildTimezoneEntries(now), [now]);
  const currentEntry = entries.find(entry => entry.zone === current);
  const regions = TIMEZONE_REGIONS.map(region => ({ region, items: entries.filter(entry => entry.region === region) }));

  return (
    <Menu>
      <MenuTrigger
        className='btn btn-ghost btn-sm gap-1'
        aria-label={`${t('widget.timezone')}：${currentEntry?.offset ?? current}`}
        data-testid='admin-widget-timezone'
      >
        <Clock size={16} />
        <span className='admin-widget-text text-xs'>{currentEntry?.offset ?? current}</span>
      </MenuTrigger>
      <MenuContent align='end' className={`${MENU_CONTENT_CLASS} admin-popover-list`}>
        <MenuRadioGroup
          aria-label={t('widget.timezone')}
          value={app.timezone}
          onValueChange={zone => shell.preferences.setPath('app.timezone', zone)}
        >
          <MenuRadioItem value='' closeOnSelect className={MENU_ITEM_CLASS}>
            <span>{t('prefs.option.app.timezone.system')}</span>
            <MenuItemIndicator>
              <Check size={14} />
            </MenuItemIndicator>
          </MenuRadioItem>
          {regions.map(group => (
            <MenuGroup key={group.region} aria-label={t(`timezone.region.${group.region}`)}>
              <div className={MENU_GROUP_LABEL_CLASS} aria-hidden='true'>
                {t(`timezone.region.${group.region}`)}
              </div>
              {group.items.map(entry => (
                <MenuRadioItem key={entry.zone} value={entry.zone} closeOnSelect className={MENU_ITEM_CLASS}>
                  <span>
                    {entry.city}
                    <MenuItemIndicator className='ms-1 inline'>
                      <Check size={14} className='inline' />
                    </MenuItemIndicator>
                  </span>
                  <span className='text-xs opacity-70'>
                    {timeInZone(entry.zone, now)} · {entry.offset}
                  </span>
                </MenuRadioItem>
              ))}
            </MenuGroup>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
