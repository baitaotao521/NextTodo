<!-- Stands in for VitePress's VPDocOutlineItem (config.ts), so that "本页内容" lists the second-level headings
     and folds what is under each, opened and closed with its caret. -->
<script setup lang="ts">
import { reactive, watch } from "vue";
import { useRoute } from "vitepress";

type Item = { title: string; link: string; children?: Item[] };

// `inner` is a group's own list. VitePress passes `root` only to the aside's, not to the phone's menu.
defineProps<{ headers: Item[]; root?: boolean; inner?: boolean }>();

// By the heading's hash, which another page can have too.
const open = reactive(new Set<string>());
const route = useRoute();
watch(() => route.path, () => open.clear());

function onClick({ target: el }: Event) {
  const id = (el as HTMLAnchorElement).href.split("#")[1];
  document.getElementById(decodeURIComponent(id))?.focus({ preventScroll: true });
}

function toggle(link: string) {
  if (!open.delete(link)) open.add(link);
}
</script>

<template>
  <ul class="VPDocOutlineItem" :class="root ? 'root' : 'nested'">
    <li v-for="{ children, link, title } in headers" :key="link" :class="{ fold: !inner && children?.length, open: open.has(link) }">
      <div class="row">
        <a class="outline-link" :href="link" @click="onClick" :title="title">{{ title }}</a>
        <button v-if="!inner && children?.length" class="caret" type="button" :aria-label="title" :aria-expanded="open.has(link)" @click="toggle(link)">
          <span class="vpi-chevron-right caret-icon" />
        </button>
      </div>
      <OutlineItem v-if="children?.length" v-show="inner || open.has(link)" :headers="children" inner />
    </li>
  </ul>
</template>

<style>
/* VitePress places its marker from the active link's offsetTop as the page scrolls, and a group folding or
   unfolding moves the link without a scroll: the marker below stays on it. */
.VPDocAsideOutline .outline-marker {
  display: none;
}
</style>

<style scoped>
.root {
  position: relative;
  z-index: 1;
}

.nested {
  padding-right: 16px;
  padding-left: 16px;
}

.row {
  display: flex;
  align-items: center;
}

.outline-link {
  flex: 1;
  min-width: 0;
  display: block;
  line-height: 32px;
  font-size: 14px;
  font-weight: 400;
  color: var(--vp-c-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 0.5s;
}

.outline-link:hover,
.outline-link.active {
  color: var(--vp-c-text-1);
  transition: color 0.25s;
}

/* On the aside's left border, where VitePress's was; on a folded group's title while its link is hidden. Two
   rules: a browser without :has() drops the whole rule it is in. */
.outline-link.active::before {
  content: "";
  position: absolute;
  left: -17px;
  width: 2px;
  height: 18px;
  margin-top: 7px;
  border-radius: 2px;
  background-color: var(--vp-c-brand-1);
}

.fold:not(.open):has(.active) > .row > .outline-link::before {
  content: "";
  position: absolute;
  left: -17px;
  width: 2px;
  height: 18px;
  margin-top: 7px;
  border-radius: 2px;
  background-color: var(--vp-c-brand-1);
}

.caret {
  display: flex;
  justify-content: center;
  align-items: center;
  flex-shrink: 0;
  width: 24px;
  height: 32px;
  color: var(--vp-c-text-3);
  transition: color 0.25s;
}

.caret:hover {
  color: var(--vp-c-text-1);
}

.caret-icon {
  font-size: 16px;
  transition: transform 0.25s;
}

.open > .row .caret-icon {
  transform: rotate(90deg);
}
</style>
