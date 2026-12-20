<script setup lang="ts">
import { useIsEn } from '../utils/i18n'

defineProps<{
  label: string
  level: 1 | 2 | 3 | 4
  title: string
  bullets: string[]
  href: string
}>()

const isEn = useIsEn()
</script>

<template>
  <a :href="href" class="nexa-service-card">
    <div aria-hidden="true" class="nexa-card-glow-top"></div>
    <div aria-hidden="true" class="nexa-card-glow-bottom"></div>

    <div class="nexa-card-content">
      <span class="nexa-card-badge">
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="nexa-badge-icon">
          <circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.35" />
          <circle v-if="level >= 2" cx="11.5" cy="4.5" r="2" fill="currentColor" />
          <circle v-if="level >= 3" cx="4" cy="11" r="3" fill="currentColor" />
          <circle v-if="level >= 4" cx="12" cy="12" r="4" fill="currentColor" />
        </svg>
        <span class="nexa-badge-text">{{ label }}</span>
      </span>

      <div class="nexa-card-spacer"></div>

      <h3 class="nexa-card-title">{{ title }}</h3>

      <ul class="nexa-card-bullets">
        <li v-for="bullet in bullets" :key="bullet" class="nexa-card-bullet">
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" class="nexa-bullet-icon">
            <circle cx="8" cy="8" r="6.4" stroke="currentColor" stroke-width="1.25" />
            <circle cx="8" cy="8" r="2.5" fill="currentColor" />
          </svg>
          <span>{{ bullet }}</span>
        </li>
      </ul>

      <div class="nexa-card-cta-wrap">
        <span class="nexa-card-cta-btn">
          <span>{{ isEn ? 'Read docs' : '进入文档' }}</span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M5 12h14M12 5l7 7-7 7" />
          </svg>
        </span>
      </div>
    </div>
  </a>
</template>

<style scoped>
.nexa-service-card {
  position: relative;
  display: flex;
  flex-direction: column;
  height: clamp(330px, 31vw, 480px);
  overflow: hidden;
  border-radius: 36px;
  background: rgba(10, 5, 20, 0.88);
  border: 1px solid rgba(200, 111, 255, 0.14);
  backdrop-filter: blur(36px);
  -webkit-backdrop-filter: blur(36px);
  text-decoration: none;
  outline: none;
  transition:
    border-color 500ms cubic-bezier(0.4, 0, 0.2, 1),
    box-shadow 500ms cubic-bezier(0.4, 0, 0.2, 1);
}

.nexa-service-card:hover,
.nexa-service-card:focus-visible {
  border-color: rgba(200, 111, 255, 0.36);
  box-shadow: 0 24px 60px rgba(8, 3, 24, 0.65);
}

.nexa-service-card:focus-visible {
  outline: 2px solid #5c82ff;
  outline-offset: 3px;
}

.nexa-card-glow-top {
  position: absolute;
  inset-inline: 0;
  inset-block-start: 0;
  z-index: 1;
  height: 55%;
  transform: translateY(-30%);
  background:
    radial-gradient(120% 90% at 50% 0%, rgba(200, 111, 255, 0.45), transparent 70%),
    linear-gradient(160deg, rgba(28, 78, 255, 0.35), rgba(10, 5, 20, 0) 60%);
  opacity: 0.72;
  transition:
    transform 0.5s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.5s ease;
}

.nexa-service-card:hover .nexa-card-glow-top,
.nexa-service-card:focus-visible .nexa-card-glow-top {
  transform: translateY(0);
  opacity: 1;
}

.nexa-card-glow-bottom {
  position: absolute;
  inset-inline: 0;
  inset-block-end: 0;
  z-index: 1;
  height: 55%;
  transform: translateY(100%);
  background: linear-gradient(to top, rgba(10, 5, 20, 0.96) 60%, transparent);
  opacity: 0;
  transition:
    transform 0.5s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.5s ease;
}

.nexa-service-card:hover .nexa-card-glow-bottom,
.nexa-service-card:focus-visible .nexa-card-glow-bottom {
  transform: translateY(0);
  opacity: 1;
}

.nexa-card-content {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: clamp(20px, 2.2vw, 32px) clamp(18px, 2.2vw, 30px);
}

.nexa-card-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  width: fit-content;
  flex-shrink: 0;
  border-radius: 999px;
  background: #291f39;
  padding: clamp(7px, 0.7vw, 10px) clamp(12px, 1.25vw, 18px);
  color: #ffffff;
}

.nexa-badge-icon {
  width: 17px;
  height: 17px;
  flex-shrink: 0;
  color: #c86fff;
}

.nexa-badge-text {
  font-size: clamp(12.5px, 0.95vw, 14.5px);
  font-weight: 500;
}

.nexa-card-spacer {
  flex-grow: 1;
}

.nexa-card-title {
  margin: 0;
  font-size: clamp(17px, 1.55vw, 22px);
  line-height: 1.35;
  font-weight: 500;
  color: #ffffff;
  transition: transform 500ms cubic-bezier(0.4, 0, 0.2, 1);
}

.nexa-service-card:hover .nexa-card-title,
.nexa-service-card:focus-visible .nexa-card-title {
  transform: translateY(-8px);
}

.nexa-card-bullets {
  list-style: none;
  margin: 14px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.nexa-card-bullet {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: clamp(13px, 0.98vw, 14.5px);
  line-height: 1.48;
  color: #cfc4ee;
}

.nexa-bullet-icon {
  width: 14px;
  height: 14px;
  margin-top: 3px;
  flex-shrink: 0;
  color: #c86fff;
}

.nexa-card-cta-wrap {
  max-height: 0;
  opacity: 0;
  transform: translateY(20px);
  overflow: hidden;
  transition:
    max-height 500ms cubic-bezier(0.4, 0, 0.2, 1),
    opacity 500ms cubic-bezier(0.4, 0, 0.2, 1),
    transform 500ms cubic-bezier(0.4, 0, 0.2, 1);
}

.nexa-service-card:hover .nexa-card-cta-wrap,
.nexa-service-card:focus-visible .nexa-card-cta-wrap {
  max-height: 80px;
  opacity: 1;
  transform: translateY(0);
}

/* On touch-only devices, keep the action button visible without requiring hover */
@media (hover: none) {
  .nexa-card-cta-wrap {
    max-height: 76px;
    opacity: 1;
    transform: translateY(0);
  }
}

.nexa-card-cta-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  margin-top: 16px;
  padding: clamp(10px, 0.9vw, 13px) 0;
  border-radius: 12px;
  background-color: #1c4eff;
  color: #ffffff;
  font-size: clamp(13.5px, 1.05vw, 15px);
  font-weight: 500;
  transition: background-color 0.2s ease;
}

.nexa-service-card:hover .nexa-card-cta-btn {
  background-color: #2f5eff;
}

@media (prefers-reduced-motion: reduce) {
  .nexa-service-card,
  .nexa-card-glow-top,
  .nexa-card-glow-bottom,
  .nexa-card-title,
  .nexa-card-cta-wrap {
    transition: none;
  }
}
</style>
