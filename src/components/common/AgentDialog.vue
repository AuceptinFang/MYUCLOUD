<script setup>
import { onMounted, ref } from 'vue'

// 「连接 Agent」：先讲清楚提示词能做什么、带着什么，再让用户复制
const props = defineProps({
  buildPrompt: { type: Function, required: true },
  renewable: { type: Boolean, default: false },
})
const emit = defineEmits(['close'])

const dialog = ref(null)
const copied = ref(false)
const fallbackText = ref('')

async function copy() {
  const text = props.buildPrompt()
  try {
    await navigator.clipboard.writeText(text)
    fallbackText.value = ''
    copied.value = true
  } catch {
    // 浏览器不允许写剪贴板时，把提示词放进文本框让用户手动复制
    fallbackText.value = text
    copied.value = false
  }
}

onMounted(() => dialog.value.showModal())
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="agent-dialog" aria-labelledby="agent-title" @close="emit('close')">
      <header class="agent-header">
        <strong id="agent-title">连接 Agent</strong>
        <button type="button" class="button-secondary" @click="dialog.close()">关闭</button>
      </header>

      <p class="agent-lead">
        让 Claude Code、Codex 等在你电脑上运行的 agent 替你操作 UCloud：查看待办、下载课程资料、提交作业、填写问卷和测验。
      </p>
      <ol class="agent-steps">
        <li>点「复制提示词」。</li>
        <li>粘贴到 agent 的对话里。它会下载 MYUCLOUD 命令行工具，用提示词里的凭证登录你的账号。</li>
        <li>之后直接告诉它要做什么，例如「这周有哪些作业要交」。</li>
      </ol>

      <p class="notice warning">
        提示词里有你的登录凭证，会留在 agent 的对话记录里。拿到它就能以你的身份操作 UCloud，只粘贴给自己信任的 agent，不要发到群聊或公开的地方。
      </p>
      <p class="agent-hint">
        <template v-if="renewable">凭证会自动续期，一般不用重新复制；agent 提示凭证失效时，回到这里再复制一次。</template>
        <template v-else>你是用 Blade-Auth 登录的，凭证大约 2 小时后失效，到时需要重新复制。改用统一认证登录后再复制，凭证可以自动续期。</template>
        在网页上退出登录不会让已复制的凭证失效；不想再让 agent 使用时，让它运行 <code>logout</code> 删除保存的凭证。
      </p>

      <template v-if="fallbackText">
        <p class="notice error" role="alert">浏览器没有允许写入剪贴板，请手动全选复制下面的内容。</p>
        <textarea class="agent-fallback" readonly rows="6" :value="fallbackText" @focus="$event.target.select()" />
      </template>

      <div class="agent-actions">
        <button type="button" @click="copy">
          <span aria-live="polite">{{ copied ? '已复制' : '复制提示词' }}</span>
        </button>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.agent-dialog {
  width: min(560px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  box-sizing: border-box;
  padding: 20px;
  border: 0;
  border-radius: 16px;
  color: var(--ink);
}
.agent-dialog::backdrop {
  background: rgb(15 23 42 / 45%);
}
.agent-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}
.agent-lead {
  margin: 0;
  line-height: 1.7;
}
.agent-steps {
  display: grid;
  gap: 6px;
  margin: 12px 0 16px;
  padding-left: 1.4em;
  line-height: 1.6;
}
.agent-hint {
  margin: 12px 0 0;
  color: var(--muted);
  font-size: 0.92em;
  line-height: 1.7;
}
.agent-fallback {
  width: 100%;
  box-sizing: border-box;
  margin-top: 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  resize: vertical;
}
.agent-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}
</style>
