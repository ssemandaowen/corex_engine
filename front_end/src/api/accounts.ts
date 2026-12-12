import client from './client';

export type TradingAccountType = 'paper' | 'live';

export interface TradingAccount {
  accountId: string;
  userId: string;
  type: TradingAccountType;
  label: string | null;
  brokerBinding: { adapter: string; credentialRef: string } | null;
  isDefault: boolean;
  status: 'active' | 'archived';
}

export const accountsApi = {
  list: () => client.get('/api/accounts').then(res => res.data),
  create: (type: TradingAccountType, label?: string) =>
    client.post('/api/accounts', { type, label }).then(res => res.data),
  setDefault: (accountId: string) =>
    client.patch(`/api/accounts/${accountId}/default`).then(res => res.data),
  archive: (accountId: string) =>
    client.patch(`/api/accounts/${accountId}/archive`).then(res => res.data),
};
