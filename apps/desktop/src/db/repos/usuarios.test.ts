import { describe, expect, it } from 'vitest'
import { intentarLogin } from './login'
import { setupConAdmin } from './testing'
import {
  actualizarUsuario,
  crearUsuario,
  listarUsuarios,
  resetearPin,
  setUsuarioActivo,
} from './usuarios'

const eventos = (sqlite: Awaited<ReturnType<typeof setupConAdmin>>['sqlite']) =>
  (
    sqlite
      .prepare('select tipo, perfil_id, detalle from eventos_seguridad order by ocurrido_en, rowid')
      .all() as { tipo: string; perfil_id: string; detalle: string }[]
  ).map((e) => ({ ...e, detalle: JSON.parse(e.detalle) as Record<string, unknown> }))

describe('usuarios', () => {
  it('alta: hashea el PIN, registra usuario_alta (perfil_id = quien lo hizo) y outbox', async () => {
    const { db, sqlite, pins, actor, admin, contar } = await setupConAdmin()
    const u = await crearUsuario(db, pins, actor, {
      nombre: 'Ana',
      rol: 'cajero',
      sedes: [actor.sedeId],
      pin: '4826',
      pinConfirmacion: '4826',
    })
    expect(sqlite.prepare('select pin_hash from perfiles where id = ?').get(u.id)).toEqual({
      pin_hash: 'fake:4826',
    })
    expect(eventos(sqlite)).toEqual([
      {
        tipo: 'usuario_alta',
        perfil_id: admin.id,
        detalle: {
          usuario_id: u.id,
          nombre: 'Ana',
          rol: 'cajero',
          sedes: JSON.stringify([actor.sedeId]),
        },
      },
    ])
    expect(contar('outbox', "tabla = 'perfiles'")).toBe(1)
    expect(contar('outbox', "tabla = 'eventos_seguridad'")).toBe(1)
    // The new user can log in.
    const r = await intentarLogin(db, pins, {
      cajaId: actor.cajaId,
      sedeId: actor.sedeId,
      perfilId: u.id,
      pin: '4826',
    })
    expect(r.tipo).toBe('ok')
  })

  it('alta rechaza PIN inválido para el rol y nombres repetidos', async () => {
    const { db, pins, actor } = await setupConAdmin()
    await expect(
      crearUsuario(db, pins, actor, {
        nombre: 'Encargado',
        rol: 'encargado',
        sedes: [actor.sedeId],
        pin: '4826',
        pinConfirmacion: '4826',
      }),
    ).rejects.toThrow(/entre 6 y 8/)
    await expect(
      crearUsuario(db, pins, actor, {
        nombre: 'diego',
        rol: 'cajero',
        sedes: [actor.sedeId],
        pin: '4826',
        pinConfirmacion: '4826',
      }),
    ).rejects.toThrow(/Ya existe/)
  })

  it('el encargado no gestiona usuarios (se verifica contra la base)', async () => {
    const { db, pins, actor } = await setupConAdmin()
    const enc = await crearUsuario(db, pins, actor, {
      nombre: 'Enc',
      rol: 'encargado',
      sedes: [actor.sedeId],
      pin: '730194',
      pinConfirmacion: '730194',
    })
    const actorEnc = { ...actor, perfilId: enc.id }
    await expect(
      crearUsuario(db, pins, actorEnc, {
        nombre: 'X',
        rol: 'cajero',
        sedes: [actor.sedeId],
        pin: '4826',
        pinConfirmacion: '4826',
      }),
    ).rejects.toThrow(/permiso/)
  })

  it('no se puede desactivar a sí mismo ni quitar el último admin', async () => {
    const { db, pins, actor, admin } = await setupConAdmin()
    await expect(setUsuarioActivo(db, actor, admin.id, false)).rejects.toThrow(/propio/)
    await expect(
      actualizarUsuario(db, pins, actor, admin.id, {
        nombre: 'Diego',
        rol: 'encargado',
        sedes: [actor.sedeId],
      }),
    ).rejects.toThrow(/al menos un administrador/)

    // With a second admin, the first one can be demoted by the second.
    const otro = await crearUsuario(db, pins, actor, {
      nombre: 'Otra admin',
      rol: 'admin',
      pin: '730194',
      pinConfirmacion: '730194',
    })
    const actorOtro = { ...actor, perfilId: otro.id }
    await actualizarUsuario(db, pins, actorOtro, admin.id, {
      nombre: 'Diego',
      rol: 'encargado',
      sedes: [actor.sedeId],
    })
    // ...and now the second one is the last admin.
    await expect(setUsuarioActivo(db, actor, otro.id, false)).rejects.toThrow(/permiso/)
    await expect(
      actualizarUsuario(db, pins, actorOtro, otro.id, {
        nombre: 'Otra admin',
        rol: 'cajero',
        sedes: [actor.sedeId],
      }),
    ).rejects.toThrow(/al menos un administrador/)
  })

  it('cambio de rol: evento, y PIN nuevo obligatorio si el rol exige uno más largo', async () => {
    const { db, sqlite, pins, actor } = await setupConAdmin()
    const ana = await crearUsuario(db, pins, actor, {
      nombre: 'Ana',
      rol: 'cajero',
      sedes: [actor.sedeId],
      pin: '4826',
      pinConfirmacion: '4826',
    })
    await expect(
      actualizarUsuario(db, pins, actor, ana.id, {
        nombre: 'Ana',
        rol: 'encargado',
        sedes: [actor.sedeId],
      }),
    ).rejects.toThrow(/PIN nuevo/)
    await actualizarUsuario(db, pins, actor, ana.id, {
      nombre: 'Ana',
      rol: 'encargado',
      sedes: [actor.sedeId],
      pin: { pin: '730194', pinConfirmacion: '730194' },
    })
    expect(eventos(sqlite).map((e) => [e.tipo, e.detalle])).toEqual([
      ['usuario_alta', expect.anything()],
      [
        'usuario_rol_cambiado',
        { usuario_id: ana.id, nombre: 'Ana', rol_anterior: 'cajero', rol_nuevo: 'encargado' },
      ],
      ['pin_reseteado', { usuario_id: ana.id, nombre: 'Ana' }],
    ])
    const fila = sqlite
      .prepare('select rol, pin_hash, version from perfiles where id = ?')
      .get(ana.id)
    expect(fila).toEqual({ rol: 'encargado', pin_hash: 'fake:730194', version: 2 })
  })

  it('desactivar/reactivar y resetear PIN registran eventos; inactivos no entran', async () => {
    const { db, sqlite, pins, actor } = await setupConAdmin()
    const ana = await crearUsuario(db, pins, actor, {
      nombre: 'Ana',
      rol: 'cajero',
      sedes: [actor.sedeId],
      pin: '4826',
      pinConfirmacion: '4826',
    })
    await setUsuarioActivo(db, actor, ana.id, false)
    const login = (pin: string) =>
      intentarLogin(db, pins, {
        cajaId: actor.cajaId,
        sedeId: actor.sedeId,
        perfilId: ana.id,
        pin,
      })
    expect((await login('4826')).tipo).toBe('fallido')

    await setUsuarioActivo(db, actor, ana.id, true)
    await expect(
      resetearPin(db, pins, actor, ana.id, { pin: '1234', pinConfirmacion: '1234' }),
    ).rejects.toThrow(/secuencia/)
    await resetearPin(db, pins, actor, ana.id, { pin: '5937', pinConfirmacion: '5937' })
    expect((await login('5937')).tipo).toBe('ok')

    expect(eventos(sqlite).map((e) => e.tipo)).toEqual([
      'usuario_alta',
      'usuario_desactivado',
      'pin_fallido',
      'usuario_reactivado',
      'pin_reseteado',
      'pin_ok',
    ])
    expect((await listarUsuarios(db)).map((u) => [u.nombre, u.activo])).toEqual([
      ['Ana', true],
      ['Diego', true],
    ])
  })

  it('el dueño gestiona usuarios pero no admins; las sedes se asignan y su cambio queda registrado', async () => {
    const { db, sqlite, pins, actor, admin, otraSede } = await setupConAdmin()
    const campus = await otraSede()
    const duenia = await crearUsuario(db, pins, actor, {
      nombre: 'Marta',
      rol: 'duenio',
      sedes: [actor.sedeId],
      pin: '730194',
      pinConfirmacion: '730194',
    })
    // Admin/dueño don't keep sedes (they access all of them).
    expect(
      sqlite.prepare('select count(*) n from perfil_sedes where perfil_id = ?').get(duenia.id),
    ).toEqual({ n: 0 })
    const actorDuenia = { ...actor, perfilId: duenia.id }

    const caj = await crearUsuario(db, pins, actorDuenia, {
      nombre: 'Ana',
      rol: 'cajero',
      sedes: [actor.sedeId],
      pin: '4826',
      pinConfirmacion: '4826',
    })
    await expect(
      crearUsuario(db, pins, actorDuenia, {
        nombre: 'Otro admin',
        rol: 'admin',
        pin: '815372',
        pinConfirmacion: '815372',
      }),
    ).rejects.toThrow(/Solo un administrador/)
    await expect(setUsuarioActivo(db, actorDuenia, admin.id, false)).rejects.toThrow(
      /Solo un administrador/,
    )
    await expect(
      resetearPin(db, pins, actorDuenia, admin.id, { pin: '815372', pinConfirmacion: '815372' }),
    ).rejects.toThrow(/Solo un administrador/)

    sqlite.prepare('delete from eventos_seguridad').run()
    await actualizarUsuario(db, pins, actorDuenia, caj.id, {
      nombre: 'Ana',
      rol: 'cajero',
      sedes: [campus.sedeId],
    })
    expect(eventos(sqlite)).toEqual([
      expect.objectContaining({
        tipo: 'usuario_sedes_cambiadas',
        detalle: {
          usuario_id: caj.id,
          nombre: 'Ana',
          sedes_anteriores: JSON.stringify([actor.sedeId]),
          sedes_nuevas: JSON.stringify([campus.sedeId]),
        },
      }),
    ])
    expect((await listarUsuarios(db)).find((u) => u.id === caj.id)?.sedes).toEqual([campus.sedeId])
    // Now Ana can't log in on this caja (her sede is Campus).
    const r = await intentarLogin(db, pins, {
      cajaId: actor.cajaId,
      sedeId: actor.sedeId,
      perfilId: caj.id,
      pin: '4826',
    })
    expect(r.tipo).toBe('fallido')
  })

  it('encargado y cajero necesitan al menos una sede existente', async () => {
    const { db, pins, actor } = await setupConAdmin()
    const base = { nombre: 'Ana', rol: 'cajero' as const, pin: '4826', pinConfirmacion: '4826' }
    await expect(crearUsuario(db, pins, actor, base)).rejects.toThrow(/al menos una sede/)
    await expect(crearUsuario(db, pins, actor, { ...base, sedes: ['no-existe'] })).rejects.toThrow(
      /no existe/,
    )
  })
})
