<script setup lang="ts">
import DefaultTheme from 'vitepress/theme'
import ScrollProgressBar from './components/ScrollProgressBar.vue'

const { Layout } = DefaultTheme
</script>

<template>
  <Layout>
    <template #layout-top>
      <ScrollProgressBar />
    </template>
  </Layout>
</template>
