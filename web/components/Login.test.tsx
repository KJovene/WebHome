import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Login } from './Login';

function setup(status: number) {
  const fetchMock = vi.fn(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', fetchMock);
  const onSuccess = vi.fn();
  render(<Login onSuccess={onSuccess} />);
  return { fetchMock, onSuccess };
}

function submit(password: string, shared = false) {
  fireEvent.change(screen.getByLabelText('Mot de passe'), { target: { value: password } });
  if (shared) fireEvent.click(screen.getByLabelText(/Ordinateur partagé/));
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
}

describe('Login', () => {
  it('posts { password, shared } as JSON and calls onSuccess on 204', async () => {
    const { fetchMock, onSuccess } = setup(204);
    submit('hunter2', true);
    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/login');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({ password: 'hunter2', shared: true });
  });

  it('sends shared: false when the box is left unchecked', async () => {
    const { fetchMock, onSuccess } = setup(204);
    submit('hunter2');
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ password: 'hunter2', shared: false });
  });

  it('shows « Mot de passe incorrect » on 401', async () => {
    const { onSuccess } = setup(401);
    submit('wrong');
    expect((await screen.findByRole('alert')).textContent).toBe('Mot de passe incorrect');
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('shows the rate-limit message on 429', async () => {
    setup(429);
    submit('wrong');
    expect((await screen.findByRole('alert')).textContent)
      .toBe('Trop de tentatives, réessaie dans 15 minutes');
  });

  it('says the server is unreachable when fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network'); }));
    render(<Login onSuccess={vi.fn()} />);
    submit('x');
    expect((await screen.findByRole('alert')).textContent).toMatch(/Serveur injoignable/);
  });
});
