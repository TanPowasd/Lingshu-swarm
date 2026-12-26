/**
 * Thin backward-compatible facade for `dsh-swarm/protocol`.
 *
 * Modular source of truth lives under `./protocol/{types,runtime,rpc,tools,index}.ts`.
 * Zero Node.js or Host-only runtime imports so both Host ESM and Browser `client.js` share it cleanly.
 *
 * @module dsh-swarm/protocol
 */

export * from './protocol/index.js'
