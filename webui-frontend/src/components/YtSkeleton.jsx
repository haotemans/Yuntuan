import { screen } from '../screen'
import './YtSkeleton.css'

export default screen(function YtSkeleton(props) {
  // 通用占位骨架块：替代加载中的"空数据"闪烁，与亮暗主题自动适配

  return () => (
    <div class="yt-skeleton" style={{ height: props.height + 'px', borderRadius: props.radius + 'px' }} aria-hidden="true" />
  )
}, { height: 16, radius: 8 })
