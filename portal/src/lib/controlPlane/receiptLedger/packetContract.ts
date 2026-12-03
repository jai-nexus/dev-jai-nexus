import Ajv2020, { type ValidateFunction } from "ajv/dist/2020.js";
import { parseJaiAddress } from "../../../../scripts/lib/jai-handle.mjs";

export type DeliveryMode = "PLANE_BROADCAST" | "ROLE_ANYCAST" | "INSTANCE_UNICAST";
export type Packet = {
  protocol: "JAI::PING:1.1" | "JAI::PONG:1.1";
  packet_id: string;
  in_reply_to: string | null;
  from: string;
  to: string;
  expected_base_sha: string;
  delivery_mode: DeliveryMode;
  action_scope: readonly string[];
  repo_mutations_authorized: boolean;
  authority_from_address: false;
  layer_2_spend_usd: 0;
  verifier_authority: false;
  merge_authorized: false;
};

const seatSegment = /^[A-Z][A-Z0-9_]*$/;
const repositorySeats = new Set(["JAI::DEV::BUILDER", "JAI::DEV::VERIFIER", "JAI::DEV::OPERATOR",
  "JAI::DEV::ARCHITECT", "JAI::DEV::LIBRARIAN"]);
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

export function parseAddress(id: string) {
  return parseJaiAddress(id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// The expected reply and independently identified recipient come from the caller's
// trusted context. Neither value is read from an attestation inside the envelope.
export function validatePacket(value: unknown, context: {
  currentBaseSha: string; replyTo?: string; attestedRecipient?: string;
}): asserts value is Packet {
  if (!isRecord(value) || (value.protocol !== "JAI::PING:1.1" && value.protocol !== "JAI::PONG:1.1"))
    throw new Error("Invalid packet protocol");
  const fields: (keyof Packet)[] = ["protocol", "packet_id", "in_reply_to", "from", "to", "expected_base_sha",
    "delivery_mode", "action_scope", "repo_mutations_authorized", "authority_from_address", "layer_2_spend_usd",
    "verifier_authority", "merge_authorized"];
  if (Object.keys(value).length !== fields.length || !fields.every(key => Object.hasOwn(value, key)))
    throw new Error("Unexpected packet fields");
  if (typeof value.packet_id !== "string" || !idPattern.test(value.packet_id)) throw new Error("Invalid packet ID");
  if (value.protocol === "JAI::PONG:1.1") {
    if (typeof value.in_reply_to !== "string" || !idPattern.test(value.in_reply_to) ||
        value.in_reply_to === value.packet_id || value.in_reply_to !== context.replyTo) throw new Error("Unbound reply");
  } else if (value.in_reply_to !== null) throw new Error("PING requires a null reply reference");

  if (typeof value.expected_base_sha !== "string" || !/^[0-9a-f]{40}$/.test(value.expected_base_sha) ||
      value.expected_base_sha !== context.currentBaseSha) throw new Error("Invalid or stale packet base");
  if (!Array.isArray(value.action_scope) || !value.action_scope.length ||
      !Array.from(value.action_scope).every(item => typeof item === "string" && item.trim().length > 0))
    throw new Error("Missing action scope");
  if (typeof value.repo_mutations_authorized !== "boolean" || value.authority_from_address !== false ||
      value.layer_2_spend_usd !== 0 || value.verifier_authority !== false || value.merge_authorized !== false)
    throw new Error("Missing or conflicting non-authorizations");
  if (typeof value.from !== "string" || typeof value.to !== "string") throw new Error("Missing addresses");
  parseAddress(value.from);
  if (value.repo_mutations_authorized && !repositorySeats.has(parseAddress(value.to).seat))
    throw new Error("Repository mutation requires a repository role");
  switch (value.delivery_mode) {
    case "PLANE_BROADCAST":
      if (!value.to.startsWith("JAI::") || !seatSegment.test(value.to.slice(5)) || value.repo_mutations_authorized)
        throw new Error("Broadcast requires a plane and read-only scope");
      break;
    case "ROLE_ANYCAST":
      if (parseAddress(value.to).session) throw new Error("Anycast requires a seat");
      break;
    case "INSTANCE_UNICAST": {
      const target = parseAddress(value.to);
      if (!target.session || !target.declared || value.to !== context.attestedRecipient)
        throw new Error("Unicast requires an independently attested instance");
      break;
    }
    default: throw new Error("Unknown delivery mode");
  }
}

export function importLegacyPing(value: unknown) {
  if (!isRecord(value) || value.protocol !== "JAI::PING/1.0" ||
      typeof value.envelope_id !== "string" || !idPattern.test(value.envelope_id))
    throw new Error("Invalid legacy PING");
  return Object.freeze({ source_id: value.envelope_id, protocol: "JAI::PING/1.0",
    read_only: true, repo_mutations_authorized: false, authority_granted: false } as const);
}

// Pinned Chamber A v1.3 schema, with the routed address aliases and strict string endings.
const pingV13Schema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "urn:jai:ping:v1.3",
  "title": "JAI::PING:1.3 Closed Envelope (v1.2 + X14-T3-01 contiguous-collector-prefix outcome; superset of valid v1.1/v1.2 packets)",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "jai_ping"
  ],
  "properties": {
    "jai_ping": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "protocol",
        "msg_id",
        "packet_kind",
        "timestamp_utc",
        "as_of_utc",
        "from",
        "to",
        "posture",
        "authority",
        "subject",
        "statements"
      ],
      "properties": {
        "protocol": {
          "enum": [
            "JAI::PING:1.1",
            "JAI::PING:1.2",
            "JAI::PING:1.3"
          ]
        },
        "msg_id": {
          "type": "string",
          "pattern": "^[A-Z][A-Z0-9_-]{7,127}(?![\\s\\S])"
        },
        "packet_kind": {
          "enum": [
            "PING",
            "PONG",
            "RECEIPT"
          ]
        },
        "timestamp_utc": {
          "$ref": "#/$defs/utc"
        },
        "as_of_utc": {
          "$ref": "#/$defs/utc"
        },
        "from": {
          "$ref": "#/$defs/actor"
        },
        "to": {
          "type": "array",
          "minItems": 1,
          "uniqueItems": true,
          "items": {
            "$ref": "#/$defs/actor"
          }
        },
        "cc": {
          "type": "array",
          "uniqueItems": true,
          "items": {
            "$ref": "#/$defs/actor"
          }
        },
        "in_reply_to": {
          "oneOf": [
            {
              "$ref": "#/$defs/msgref"
            },
            {
              "type": "array",
              "minItems": 1,
              "maxItems": 16,
              "uniqueItems": true,
              "items": {
                "$ref": "#/$defs/msgref"
              }
            }
          ]
        },
        "cohort_id": {
          "type": "string",
          "pattern": "^[A-Z0-9_-]{4,128}$"
        },
        "cohort": {
          "$ref": "#/$defs/cohort"
        },
        "sender_slot": {
          "$ref": "#/$defs/actor"
        },
        "posture": {
          "const": "STRICT_EXPLORATION_QUARANTINE"
        },
        "authority": {
          "$ref": "#/$defs/authority"
        },
        "subject": {
          "type": "string",
          "minLength": 1,
          "maxLength": 512
        },
        "statements": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/statement"
          }
        },
        "response": {
          "$ref": "#/$defs/response"
        },
        "receipt": {
          "$ref": "#/$defs/receipt"
        },
        "posture_note": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "supersedes_msg_id": {
          "$ref": "#/$defs/msgref"
        }
      },
      "allOf": [
        {
          "if": {
            "properties": {
              "packet_kind": {
                "const": "PING"
              }
            }
          },
          "then": {
            "not": {
              "anyOf": [
                {
                  "required": [
                    "sender_slot"
                  ]
                },
                {
                  "required": [
                    "response"
                  ]
                },
                {
                  "required": [
                    "receipt"
                  ]
                },
                {
                  "required": [
                    "supersedes_msg_id"
                  ]
                }
              ]
            }
          }
        },
        {
          "if": {
            "properties": {
              "packet_kind": {
                "const": "PONG"
              }
            }
          },
          "then": {
            "required": [
              "in_reply_to",
              "sender_slot",
              "response"
            ],
            "not": {
              "anyOf": [
                {
                  "required": [
                    "cohort"
                  ]
                },
                {
                  "required": [
                    "receipt"
                  ]
                }
              ]
            }
          }
        },
        {
          "if": {
            "properties": {
              "packet_kind": {
                "const": "RECEIPT"
              }
            }
          },
          "then": {
            "required": [
              "in_reply_to",
              "receipt"
            ],
            "not": {
              "anyOf": [
                {
                  "required": [
                    "cohort"
                  ]
                },
                {
                  "required": [
                    "response"
                  ]
                },
                {
                  "required": [
                    "supersedes_msg_id"
                  ]
                }
              ]
            }
          }
        },
        {
          "if": {
            "required": [
              "cohort"
            ]
          },
          "then": {
            "required": [
              "cohort_id"
            ],
            "properties": {
              "packet_kind": {
                "const": "PING"
              }
            }
          }
        }
      ]
    }
  },
  "$defs": {
    "utc": {
      "type": "string",
      "pattern": "^[0-9]{4}-(0[1-9]|1[0-2])-([0-2][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\\.[0-9]{1,6})?Z$"
    },
    "actor": {
      "type": "string",
      "pattern": "^(?:JAI::[A-Z][A-Z0-9_]*::[A-Z][A-Z0-9_]*|CONTROL_THREAD|(?:JAI::COUNCIL::)?(?:VERIFIER:AUDITOR|ARCHITECT:SUPPORT))(?![\\s\\S])"
    },
    "hash": {
      "type": "string",
      "pattern": "^[a-f0-9]{64}$"
    },
    "authority": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "authority_effect",
        "repo_mutations_authorized",
        "linear_mutations_authorized",
        "astra_burn_authorized",
        "l2_spend_cap_usd",
        "production_actions_authorized"
      ],
      "properties": {
        "authority_effect": {
          "const": "NONE"
        },
        "repo_mutations_authorized": {
          "const": false
        },
        "linear_mutations_authorized": {
          "const": false
        },
        "astra_burn_authorized": {
          "const": false
        },
        "l2_spend_cap_usd": {
          "const": "0.00"
        },
        "production_actions_authorized": {
          "const": false
        }
      }
    },
    "cohort": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "expected_senders",
        "barrier_policy",
        "quorum_min",
        "veto_authorized_senders",
        "epoch_start_utc",
        "ttl_ms",
        "on_timeout"
      ],
      "properties": {
        "expected_senders": {
          "type": "array",
          "minItems": 1,
          "uniqueItems": true,
          "items": {
            "$ref": "#/$defs/actor"
          }
        },
        "barrier_policy": {
          "enum": [
            "ALL",
            "QUORUM",
            "SHORT_CIRCUIT_VETO"
          ]
        },
        "quorum_min": {
          "type": [
            "integer",
            "null"
          ],
          "minimum": 1
        },
        "veto_authorized_senders": {
          "type": "array",
          "uniqueItems": true,
          "items": {
            "$ref": "#/$defs/actor"
          }
        },
        "epoch_start_utc": {
          "$ref": "#/$defs/utc"
        },
        "ttl_ms": {
          "type": "integer",
          "minimum": 1,
          "maximum": 2592000000
        },
        "on_timeout": {
          "enum": [
            "DELIVER_PARTIAL_BUNDLE",
            "HOLD_INCOMPLETE"
          ]
        }
      }
    },
    "statement": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "kind",
        "code",
        "summary",
        "evidence_refs"
      ],
      "properties": {
        "kind": {
          "enum": [
            "FACT",
            "INFERENCE",
            "PROPOSAL",
            "RISK",
            "OPEN_QUESTION",
            "CONFLICT"
          ]
        },
        "code": {
          "type": "string",
          "minLength": 1,
          "maxLength": 128
        },
        "summary": {
          "type": "string",
          "minLength": 1
        },
        "evidence_refs": {
          "type": "array",
          "uniqueItems": true,
          "items": {
            "type": "string",
            "minLength": 1
          }
        }
      }
    },
    "response": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "disposition",
        "basis",
        "advisory_only"
      ],
      "properties": {
        "disposition": {
          "enum": [
            "SUPPORT",
            "CONDITIONAL",
            "HOLD",
            "VETO",
            "ABSTAIN"
          ]
        },
        "basis": {
          "type": "string",
          "minLength": 1
        },
        "advisory_only": {
          "const": true
        }
      }
    },
    "receipt": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "receipt_kind",
        "observed_msg_id",
        "slot_sender",
        "observed_packet_sha256",
        "ingest_sequence",
        "validation_verdict",
        "reason_codes"
      ],
      "properties": {
        "receipt_kind": {
          "enum": [
            "SENDER_SLOT",
            "COHORT_OUTCOME"
          ]
        },
        "observed_msg_id": {
          "type": "string",
          "minLength": 1
        },
        "slot_sender": {
          "$ref": "#/$defs/actor"
        },
        "observed_packet_sha256": {
          "$ref": "#/$defs/hash"
        },
        "ingest_sequence": {
          "type": "integer",
          "minimum": 1,
          "description": "Collector sequences are 1-based and must be contiguous for evaluation (v1.3)."
        },
        "validation_verdict": {
          "enum": [
            "VALID",
            "REJECT",
            "DUPLICATE",
            "CONFLICT",
            "LATE",
            "BEYOND_SEQUENCE_GAP"
          ]
        },
        "reason_codes": {
          "type": "array",
          "uniqueItems": true,
          "items": {
            "type": "string",
            "minLength": 1
          }
        },
        "cohort_outcome": {
          "$ref": "#/$defs/outcome"
        }
      },
      "allOf": [
        {
          "if": {
            "properties": {
              "receipt_kind": {
                "const": "COHORT_OUTCOME"
              }
            }
          },
          "then": {
            "required": [
              "cohort_outcome"
            ]
          }
        },
        {
          "if": {
            "properties": {
              "receipt_kind": {
                "const": "SENDER_SLOT"
              }
            }
          },
          "then": {
            "not": {
              "required": [
                "cohort_outcome"
              ]
            }
          }
        }
      ]
    },
    "outcome": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "status",
        "included_senders",
        "missing_senders",
        "excluded_senders",
        "deadline_utc"
      ],
      "properties": {
        "status": {
          "enum": [
            "PENDING",
            "ALL_RECEIVED",
            "QUORUM_REACHED",
            "VETOED",
            "INTEGRITY_HOLD",
            "SEQUENCE_GAP_PENDING",
            "TIMED_OUT_PARTIAL",
            "TIMED_OUT_HELD"
          ]
        },
        "included_senders": {
          "type": "array",
          "uniqueItems": true,
          "items": {
            "$ref": "#/$defs/actor"
          }
        },
        "missing_senders": {
          "type": "array",
          "uniqueItems": true,
          "items": {
            "$ref": "#/$defs/actor"
          }
        },
        "excluded_senders": {
          "type": "array",
          "uniqueItems": true,
          "items": {
            "$ref": "#/$defs/actor"
          }
        },
        "deadline_utc": {
          "$ref": "#/$defs/utc"
        },
        "sequence_contiguous_through": {
          "type": "integer",
          "minimum": 0
        },
        "timeout_final": {
          "type": "boolean"
        }
      },
      "description": "Barrier verdicts are computed over the contiguous collector prefix 1..k only. SEQUENCE_GAP_PENDING: not latched and an observation exists beyond a missing collector sequence; it is a hold, never a timeout. timeout_final=false marks a TIMED_OUT computed from as_of_utc alone (provisional)."
    },
    "msgref": {
      "type": "string",
      "pattern": "^[A-Z][A-Z0-9_-]{7,127}(?![\\s\\S])"
    }
  },
  "description": "Digest profile: sha256('JAI-PING-v1\\u0000' + RFC8785-JCS(packet)). Cross-field rules JSON Schema cannot express (sender_slot == from, seat registry, msg_id ledger) live in ping_lint.py."
};

type PingV13 = {
  protocol: "JAI::PING:1.3";
  msg_id: string;
  packet_kind: "PING" | "PONG" | "RECEIPT";
  from: string;
  to: string[];
  cc?: string[];
  sender_slot?: string;
  in_reply_to?: string | string[];
  supersedes_msg_id?: string;
  statements: { summary: string }[];
};

type PingImportContext = {
  currentBaseSha: string;
  seats: ReadonlySet<string>;
  // Previously accepted message IDs and their canonical SHA-256 digests.
  ledger: ReadonlyMap<string, string>;
};

let checkPingV13: ValidateFunction<{ jai_ping: PingV13 }> | undefined;

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (isRecord(value)) {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stableJson(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

const mutationLanguage = /\b(update|transition|set|move|close|merge|push|commit|open a pr|create|delete)\b[^.]{0,60}\b(linear|issue|jai-\d+|repo|branch|pr|status|done|main)\b/i;

export async function importPingV13(value: unknown, context: PingImportContext) {
  checkPingV13 ??= new Ajv2020({ strictSchema: true, strictTypes: false, ownProperties: true }).compile(pingV13Schema);
  if (!checkPingV13(value) || value.jai_ping.protocol !== "JAI::PING:1.3") throw new Error("Invalid jai_ping v1.3 envelope");
  if (!/^[a-f0-9]{40}$/.test(context.currentBaseSha)) throw new Error("Invalid trusted base SHA");
  const pkt = value.jai_ping;
  const cc = pkt.cc ?? [];
  const actors = [pkt.from, ...pkt.to, ...cc, ...(pkt.sender_slot ? [pkt.sender_slot] : [])];
  for (const actor of actors) {
    if (!context.seats.has(actor) || parseAddress(actor).session) throw new Error("L2 unregistered address: " + actor);
  }
  if (pkt.packet_kind === "PONG" && pkt.sender_slot !== pkt.from) throw new Error("L1 PONG sender_slot must match from");
  if (pkt.to.includes(pkt.from) || cc.includes(pkt.from) || pkt.to.some(seat => cc.includes(seat))) {
    throw new Error("L3 sender and delivery addresses must be disjoint");
  }
  const replies = typeof pkt.in_reply_to === "string" ? [pkt.in_reply_to] : pkt.in_reply_to ?? [];
  const references = [...replies, ...(pkt.supersedes_msg_id ? [pkt.supersedes_msg_id] : [])];
  if (references.some(id => id === pkt.msg_id || !context.ledger.has(id))) throw new Error("L5 unbound message reference");

  const bytes = new TextEncoder().encode(stableJson(value));
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    byte => byte.toString(16).padStart(2, "0")).join("");
  const prior = context.ledger.get(pkt.msg_id);
  if (prior !== undefined && prior !== digest) throw new Error("L4 message ID reused with different content");
  const duplicate = prior === digest;
  const warnings = pkt.statements.filter(item => mutationLanguage.test(item.summary))
    .map(() => "L6 possible mutation request in quarantine statement");
  const packets: Packet[] = [];
  if (!duplicate) {
    for (const [index, to] of [...pkt.to, ...cc].entries()) {
      const packet: Packet = {
        protocol: "JAI::PING:1.1", packet_id: pkt.msg_id + ":" + (index + 1), in_reply_to: null,
        from: pkt.from, to, expected_base_sha: context.currentBaseSha, delivery_mode: "ROLE_ANYCAST",
        action_scope: Object.freeze(["Review imported " + pkt.packet_kind]), repo_mutations_authorized: false,
        authority_from_address: false, layer_2_spend_usd: 0, verifier_authority: false, merge_authorized: false,
      };
      validatePacket(packet, context);
      packets.push(Object.freeze(packet));
    }
  }
  return Object.freeze({
    source_id: pkt.msg_id, source_kind: pkt.packet_kind, digest, duplicate,
    replies: Object.freeze([...replies]), warnings: Object.freeze(warnings), packets: Object.freeze(packets),
  });
}
