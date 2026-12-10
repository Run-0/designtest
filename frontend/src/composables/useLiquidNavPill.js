import { reactive, ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';

/**
 * 为导航栏按键提供 Apple 液态玻璃滑行胶囊（Gliding Liquid Glass Pill）：
 * - 鼠标划过任意按键时，玻璃胶囊带弹簧惯性顺滑滑行并贴合该按键
 * - 鼠标在按键内移动时产生轻微磁吸弹性位移与镜面高光追踪
 * - 按下时触发果冻回弹缩放，移出导航区自动优雅滑回当前激活项
 */
export function useLiquidNavPill(containerRef, itemSelector, enabledGetter, activeDeps = []) {
  const pill = reactive({
    visible: false,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    tx: 0,
    ty: 0,
    sx: 1,
    sy: 1,
    mx: 50,
    my: 30,
    angle: 135,
    pressed: false,
    hovering: false,
  });

  const currentTarget = ref(null);
  let rafId = 0;
  let ro = null;

  function measureTarget(el) {
    const root = containerRef.value;
    if (!root || !el || !el.isConnected) return false;
    const rootRect = root.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    if (!elRect.width || !elRect.height) return false;
    pill.x = elRect.left - rootRect.left + root.scrollLeft;
    pill.y = elRect.top - rootRect.top + root.scrollTop;
    pill.w = elRect.width;
    pill.h = elRect.height;
    pill.visible = true;
    return true;
  }

  function syncToActive() {
    if (!enabledGetter()) {
      pill.visible = false;
      pill.hovering = false;
      currentTarget.value = null;
      return;
    }
    const root = containerRef.value;
    if (!root) return;
    const activeEl = Array.from(root.querySelectorAll(itemSelector)).find(el => el.classList.contains('active')) || null;
    if (activeEl && measureTarget(activeEl)) {
      currentTarget.value = activeEl;
      pill.tx = 0;
      pill.ty = 0;
      pill.sx = 1;
      pill.sy = 1;
      pill.pressed = false;
      pill.hovering = false;
    } else if (!pill.hovering) {
      pill.visible = false;
      currentTarget.value = null;
    }
  }

  function onPointerMove(event) {
    if (!enabledGetter()) return;
    const root = containerRef.value;
    if (!root) return;
    const hit = event.target?.closest?.(itemSelector);
    if (!hit || !root.contains(hit)) return;
    if (rafId) return;
    const clientX = event.clientX;
    const clientY = event.clientY;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      const rootRect = root.getBoundingClientRect();
      const elRect = hit.getBoundingClientRect();
      if (!elRect.width || !elRect.height) return;
      const switched = currentTarget.value !== hit;
      currentTarget.value = hit;
      pill.hovering = true;
      pill.x = elRect.left - rootRect.left + root.scrollLeft;
      pill.y = elRect.top - rootRect.top + root.scrollTop;
      pill.w = elRect.width;
      pill.h = elRect.height;
      pill.visible = true;

      const nx = Math.max(-1, Math.min(1, ((clientX - elRect.left) / elRect.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, ((clientY - elRect.top) / elRect.height) * 2 - 1));
      pill.mx = Number((((nx + 1) / 2) * 100).toFixed(1));
      pill.my = Number((((ny + 1) / 2) * 100).toFixed(1));
      pill.angle = Number((135 + nx * 36).toFixed(1));
      pill.tx = Number((nx * 3.2).toFixed(2));
      pill.ty = Number((ny * 1.8).toFixed(2));
      if (switched) {
        pill.sx = 1.032;
        pill.sy = 0.965;
      } else {
        pill.sx = Number((1 + Math.abs(nx) * 0.022).toFixed(3));
        pill.sy = Number((1 + Math.abs(ny) * 0.018).toFixed(3));
      }
    });
  }

  function onPointerDown(event) {
    if (!enabledGetter()) return;
    const root = containerRef.value;
    const hit = event.target?.closest?.(itemSelector);
    if (!root || !hit || !root.contains(hit)) return;
    measureTarget(hit);
    pill.pressed = true;
  }

  function onPointerUp() {
    pill.pressed = false;
  }

  function onPointerLeave() {
    pill.hovering = false;
    pill.pressed = false;
    pill.tx = 0;
    pill.ty = 0;
    pill.sx = 1;
    pill.sy = 1;
    syncToActive();
  }

  watch([enabledGetter, ...activeDeps], () => {
    void nextTick(() => {
      syncToActive();
      window.setTimeout(syncToActive, 240);
    });
  });

  onMounted(() => {
    void nextTick(syncToActive);
    if (typeof ResizeObserver !== 'undefined' && containerRef.value) {
      ro = new ResizeObserver(() => {
        if (!enabledGetter()) return;
        if (pill.hovering && currentTarget.value) measureTarget(currentTarget.value);
        else syncToActive();
      });
      ro.observe(containerRef.value);
    }
    window.addEventListener('pointerup', onPointerUp, { passive: true });
  });

  onBeforeUnmount(() => {
    if (rafId) window.cancelAnimationFrame(rafId);
    ro?.disconnect();
    window.removeEventListener('pointerup', onPointerUp);
  });

  function pillStyle() {
    const scaleX = pill.pressed ? 0.965 : pill.sx;
    const scaleY = pill.pressed ? 0.92 : pill.sy;
    return {
      opacity: pill.visible ? 1 : 0,
      width: `${pill.w}px`,
      height: `${pill.h}px`,
      transform: `translate3d(${pill.x + pill.tx}px, ${pill.y + pill.ty}px, 0) scale(${scaleX}, ${scaleY})`,
      '--pill-mx': `${pill.mx}%`,
      '--pill-my': `${pill.my}%`,
      '--pill-angle': `${pill.angle}deg`,
    };
  }

  return {
    pill,
    pillStyle,
    syncToActive,
    onPointerMove,
    onPointerDown,
    onPointerLeave,
  };
}
