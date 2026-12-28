import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

type ArtKind = "asr" | "gguf" | "audio" | "memory" | "ai-notes"

function Frame({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <svg
      viewBox="0 0 360 200"
      fill="none"
      aria-hidden="true"
      className={cn("w-full rounded-md border border-border/60", className)}
    >
      <rect width="360" height="200" rx="12" fill="#161618" />
      <rect
        x="10"
        y="10"
        width="340"
        height="180"
        rx="8"
        fill="#1f1f23"
        stroke="#2e2e34"
      />
      {children}
    </svg>
  )
}

/** Small illustrations for Settings info popovers. */
export function InfoArt({ kind }: { kind: ArtKind }) {
  if (kind === "asr") {
    return (
      <Frame>
        <rect x="26" y="34" width="308" height="132" rx="10" fill="#17171a" />
        <rect x="46" y="54" width="86" height="24" rx="12" fill="#2a3a31" />
        <text
          x="89"
          y="70"
          textAnchor="middle"
          fontFamily="system-ui, sans-serif"
          fontSize="11"
          fontWeight="600"
          fill="#9cc4aa"
        >
          ASR
        </text>
        <rect x="146" y="54" width="126" height="8" rx="4" fill="#4a4a54" />
        <rect x="146" y="72" width="92" height="6" rx="3" fill="#2f2f36" />
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((index) => (
          <rect
            key={index}
            x={46 + index * 20}
            y={112 + ((index * 7) % 20)}
            width="10"
            height={34 - ((index * 5) % 18)}
            rx="5"
            fill={index % 3 === 0 ? "#7fae8f" : "#486853"}
          />
        ))}
        <rect x="272" y="138" width="42" height="18" rx="9" fill="#2a3a31" />
        <text
          x="293"
          y="150"
          textAnchor="middle"
          fontFamily="system-ui, sans-serif"
          fontSize="8"
          fill="#9cc4aa"
        >
          LOCAL
        </text>
      </Frame>
    )
  }

  if (kind === "gguf") {
    return (
      <Frame>
        <rect
          x="34"
          y="42"
          width="104"
          height="118"
          rx="8"
          fill="#17171a"
          stroke="#3a3a42"
        />
        <path
          d="M104 42 L138 76 V160 H34 V42 Z"
          fill="#1d1d21"
          stroke="#3a3a42"
        />
        <path d="M104 42 V76 H138" stroke="#4a4a54" />
        <text
          x="62"
          y="106"
          fontFamily="system-ui, sans-serif"
          fontSize="11"
          fontWeight="700"
          fill="#b7d3c0"
        >
          GGUF
        </text>
        <rect x="170" y="54" width="140" height="22" rx="11" fill="#2a3a31" />
        <text
          x="240"
          y="69"
          textAnchor="middle"
          fontFamily="system-ui, sans-serif"
          fontSize="9"
          fill="#9cc4aa"
        >
          LOCAL MODEL FILE
        </text>
        <rect x="170" y="94" width="118" height="8" rx="4" fill="#4a4a54" />
        <rect x="170" y="112" width="142" height="8" rx="4" fill="#3a3a42" />
        <rect x="170" y="130" width="98" height="8" rx="4" fill="#2f2f36" />
        <path
          d="M150 101 H160 M154 97 L160 101 L154 105"
          stroke="#7fae8f"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Frame>
    )
  }

  if (kind === "audio") {
    return (
      <Frame>
        <rect x="26" y="34" width="308" height="132" rx="10" fill="#17171a" />
        <rect x="46" y="52" width="92" height="22" rx="11" fill="#2a3a31" />
        <text
          x="92"
          y="67"
          textAnchor="middle"
          fontFamily="system-ui, sans-serif"
          fontSize="9"
          fill="#9cc4aa"
        >
          SILERO VAD
        </text>
        <rect x="170" y="52" width="142" height="22" rx="11" fill="#2a2a30" />
        <text
          x="241"
          y="67"
          textAnchor="middle"
          fontFamily="system-ui, sans-serif"
          fontSize="9"
          fill="#b7b7c0"
        >
          VOXLINGUA
        </text>
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((index) => (
          <rect
            key={index}
            x={44 + index * 20}
            y={102 + ((index * 9) % 22)}
            width="10"
            height={44 - ((index * 5) % 24)}
            rx="5"
            fill={index > 2 && index < 9 ? "#7fae8f" : "#34343c"}
          />
        ))}
        <rect x="46" y="144" width="70" height="6" rx="3" fill="#2f2f36" />
        <rect x="216" y="144" width="84" height="6" rx="3" fill="#2f2f36" />
      </Frame>
    )
  }

  if (kind === "memory") {
    return (
      <Frame>
        <rect
          x="28"
          y="38"
          width="86"
          height="28"
          rx="6"
          fill="#2a3a31"
          stroke="#486853"
        />
        <rect
          x="28"
          y="76"
          width="86"
          height="28"
          rx="6"
          fill="#1f1f23"
          stroke="#3a3a42"
        />
        <rect
          x="28"
          y="114"
          width="86"
          height="28"
          rx="6"
          fill="#1f1f23"
          stroke="#3a3a42"
        />
        <text
          x="71"
          y="56"
          textAnchor="middle"
          fontFamily="system-ui, sans-serif"
          fontSize="8"
          fill="#9cc4aa"
        >
          MEETINGS
        </text>
        <text
          x="71"
          y="94"
          textAnchor="middle"
          fontFamily="system-ui, sans-serif"
          fontSize="8"
          fill="#9b9ba6"
        >
          NOTES
        </text>
        <text
          x="71"
          y="132"
          textAnchor="middle"
          fontFamily="system-ui, sans-serif"
          fontSize="8"
          fill="#9b9ba6"
        >
          CHATS
        </text>
        <path
          d="M120 52 C150 52 150 100 182 100 M120 90 H182 M120 128 C150 128 150 100 182 100"
          stroke="#486853"
          strokeWidth="2"
        />
        <rect
          x="190"
          y="76"
          width="142"
          height="48"
          rx="10"
          fill="#1b2a22"
          stroke="#486853"
        />
        <text
          x="261"
          y="98"
          textAnchor="middle"
          fontFamily="system-ui, sans-serif"
          fontSize="9"
          fontWeight="600"
          fill="#b7d3c0"
        >
          LOCAL MEMORY
        </text>
        <text
          x="261"
          y="113"
          textAnchor="middle"
          fontFamily="system-ui, sans-serif"
          fontSize="7"
          fill="#7fae8f"
        >
          KEYWORD + SEMANTIC
        </text>
        <circle cx="214" cy="150" r="12" stroke="#7fae8f" strokeWidth="2" />
        <path
          d="M223 159 L234 170"
          stroke="#7fae8f"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </Frame>
    )
  }

  return (
    <Frame>
      <rect
        x="46"
        y="34"
        width="196"
        height="132"
        rx="10"
        fill="#17171a"
        stroke="#3a3a42"
      />
      <rect x="64" y="54" width="74" height="10" rx="5" fill="#7fae8f">
        <animate
          attributeName="opacity"
          values="0.55;1;0.55"
          dur="2.2s"
          repeatCount="indefinite"
        />
      </rect>
      {[0, 1, 2, 3].map((index) => (
        <rect
          key={index}
          x="64"
          y={78 + index * 18}
          width={[142, 124, 152, 96][index]}
          height="7"
          rx="3.5"
          fill={index === 0 ? "#4e735b" : "#2f2f36"}
        >
          <animate
            attributeName="opacity"
            values="0.45;1;0.45"
            dur="2.2s"
            begin={`${index * 0.22}s`}
            repeatCount="indefinite"
          />
        </rect>
      ))}
      <path
        d="M272 58 L279 72 L293 79 L279 86 L272 100 L265 86 L251 79 L265 72 Z"
        fill="#9cc4aa"
      >
        <animate
          attributeName="opacity"
          values="0.35;1;0.35"
          dur="1.8s"
          repeatCount="indefinite"
        />
        <animateTransform
          attributeName="transform"
          type="rotate"
          values="0 272 79;18 272 79;0 272 79"
          dur="2.8s"
          repeatCount="indefinite"
        />
      </path>
      <circle cx="288" cy="128" r="5" fill="#7fae8f">
        <animate
          attributeName="r"
          values="3;6;3"
          dur="1.8s"
          repeatCount="indefinite"
        />
        <animate
          attributeName="opacity"
          values="0.4;1;0.4"
          dur="1.8s"
          repeatCount="indefinite"
        />
      </circle>
      <rect x="250" y="146" width="64" height="8" rx="4" fill="#2a3a31" />
      <text
        x="282"
        y="153"
        textAnchor="middle"
        fontFamily="system-ui, sans-serif"
        fontSize="7"
        fill="#9cc4aa"
      >
        AI NOTES
      </text>
    </Frame>
  )
}
