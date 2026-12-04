import { describe, expect, it } from 'vitest'
import { pickNgrokTunnel } from '../server/example/publicUrl.js'

describe('pickNgrokTunnel', () => {
    const tunnel = (publicUrl: string, addr: string) => ({ public_url: publicUrl, proto: publicUrl.split(':')[0], config: { addr } })

    it('picks the https tunnel to this server\'s port, however its address was given', () => {
        for (const addr of ['5191', 'localhost:5191', 'http://localhost:5191', 'http://127.0.0.1:5191/']) {
            expect(pickNgrokTunnel({ tunnels: [tunnel('https://abc.ngrok-free.app', addr)] }, 5191)).toBe('https://abc.ngrok-free.app')
        }
    })

    it('skips tunnels to other ports or hosts, and http tunnels', () => {
        const body = {
            tunnels: [
                tunnel('https://other.ngrok-free.app', 'http://localhost:3000'),
                tunnel('https://remote.ngrok-free.app', 'http://192.168.1.5:5191'),
                tunnel('http://plain.ngrok-free.app', 'http://localhost:5191'),
                tunnel('https://mine.ngrok-free.app', 'http://localhost:5191'),
            ],
        }
        expect(pickNgrokTunnel(body, 5191)).toBe('https://mine.ngrok-free.app')
        expect(pickNgrokTunnel(body, 4000)).toBeUndefined()
    })

    it('ignores an answer it doesn\'t understand', () => {
        expect(pickNgrokTunnel(undefined, 5191)).toBeUndefined()
        expect(pickNgrokTunnel({ tunnels: 'nope' }, 5191)).toBeUndefined()
    })
})
