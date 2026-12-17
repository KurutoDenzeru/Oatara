package agentnoise

import (
	"strings"
	"testing"
)

const screenshotNoise = "Ponytail loaded: liteMCP servers need attention: radius: needs sign-in Run /mcp to fix.Headroom: OMP still has Headroom proxy routes; restore those routes before starting the proxy; proxy not started."

func TestEnhancedStripsPreambleBeforeHeading(t *testing.T) {
	input := screenshotNoise + "## 목표와 맥락\n\n짧은 게임 플레이 세션을 기록하고 팀 공격과 전멸 여부를 확인하는 상황이었습니다.\n## 핵심 논의\n- Speaker 2가 팀 공격, 5초 후퇴, 신나 피해, 꼬마 확인을 반복 호출했습니다."
	got := Enhanced(input)
	want := "## 목표와 맥락\n짧은 게임 플레이 세션을 기록하고 팀 공격과 전멸 여부를 확인하는 상황이었습니다.\n## 핵심 논의\n- Speaker 2가 팀 공격, 5초 후퇴, 신나 피해, 꼬마 확인을 반복 호출했습니다."
	if got != want {
		t.Fatalf("Enhanced() =\n%s\nwant:\n%s", got, want)
	}
	if strings.Contains(strings.ToLower(got), "ponytail") || strings.Contains(strings.ToLower(got), "headroom") {
		t.Fatalf("noise survived: %q", got)
	}
}

func TestEnhancedDropsStatusLineLeftovers(t *testing.T) {
	input := "Ponytail loaded: liteMCP servers need attention:\nradius: needs sign-in Run /mcp to fix.\nHeadroom: OMP still has Headroom proxy routes; restore those routes before starting the proxy; proxy not started.\n## 목표와 맥락\n짧은 게임 플레이 세션을 기록했습니다."
	got := Enhanced(input)
	want := "## 목표와 맥락\n짧은 게임 플레이 세션을 기록했습니다."
	if got != want {
		t.Fatalf("Enhanced() =\n%s\nwant:\n%s", got, want)
	}
}

func TestSummaryRemovesNoiseAndKeepsContent(t *testing.T) {
	input := screenshotNoise + "The team reviewed the launch plan and agreed to ship Friday."
	got := Summary(input)
	want := "The team reviewed the launch plan and agreed to ship Friday."
	if got != want {
		t.Fatalf("Summary() = %q, want %q", got, want)
	}
}

func TestStripRemovesKnownPluginAndProxyLines(t *testing.T) {
	input := "plugin error: failed to load\nHeadroom: route unknown\nThe team agreed on the beta scope."
	got := Summary(input)
	if got != "The team agreed on the beta scope." {
		t.Fatalf("Summary() = %q", got)
	}
}

func TestEnhancedKeepsHeadingsAndMeetingText(t *testing.T) {
	input := "## MCP server notes\nThe team fixed an error in checkout."
	got := Enhanced(input)
	if got != input {
		t.Fatalf("Enhanced() = %q, want %q", got, input)
	}
}

func TestStripLeavesOrdinaryTextAlone(t *testing.T) {
	input := "We discussed the sign-in flow and the error handling work."
	if got := Summary(input); got != input {
		t.Fatalf("Summary() = %q, want %q", got, input)
	}
}
