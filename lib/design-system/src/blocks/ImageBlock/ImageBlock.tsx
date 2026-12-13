import { MutableRefObject, useMemo, useState } from 'react';
import { Item } from 'react-photoswipe-gallery';

import { Block, BlockProps } from '../Block/Block';
import { FragmentImage } from '../Bubble/renderFragment.styles';

type ImageBlockProps = {
  showLoader?: boolean;
  image: string;
  by: string;
} & BlockProps;

export const ImageBlock = ({
  id,
  showLoader,
  image,
  variant,
  width = 'inherit',
  height,
  ...rest
}: ImageBlockProps) => {
  const [isLoaded, setIsLoaded] = useState(false);
  const [naturalWidth, setNaturalWidth] = useState(320);
  const [naturalHeight, setNaturalHeight] = useState(427);
  // Tlon stores an image's pixel size ("1200", "800"). That is its shape,
  // not how big to draw it: sizing the <img> with it stretched the image
  // once CSS capped the width. Keep the shape and let the width decide.
  const ratio = useMemo(() => {
    const w = parseFloat(String(width));
    const h = parseFloat(String(height));
    const unitless = (v: unknown) =>
      typeof v === 'number' || /^\d+(\.\d+)?$/.test(String(v ?? ''));
    return w > 0 && h > 0 && unitless(width) && unitless(height)
      ? `${w} / ${h}`
      : null;
  }, [width, height]);
  const parsedHeight = useMemo(
    () =>
      (ratio
        ? 'auto'
        : height
        ? typeof height === 'number'
          ? `${height}px`
          : height
        : '100%') as string,
    [height, ratio]
  );

  const parsedWidth = useMemo(
    () =>
      (ratio
        ? undefined
        : width
        ? typeof width === 'number'
          ? `${width}px`
          : width
        : 'fit-content') as string,
    [width, ratio]
  );

  return (
    <Block
      id={id}
      variant={variant}
      width={ratio ? 'inherit' : width}
      {...rest}
    >
      <Item
        original={image}
        thumbnail={image}
        width={naturalWidth}
        height={naturalHeight}
      >
        {({ ref, open }) => (
          <FragmentImage
            id={id}
            className="fragment-image"
            ref={ref as MutableRefObject<HTMLImageElement>}
            loading="eager"
            {...(showLoader && { isSkeleton: !isLoaded })}
            src={image}
            height={ratio ? undefined : parsedHeight}
            width={parsedWidth}
            style={ratio ? { height: 'auto', aspectRatio: ratio } : undefined}
            draggable={false}
            onLoad={() => {
              if (showLoader) {
                setIsLoaded(true);
              }
              const curr = ref && (ref.current as HTMLImageElement);
              if (curr && curr.naturalWidth) setNaturalWidth(curr.naturalWidth);
              if (curr && curr.naturalHeight)
                setNaturalHeight(curr.naturalHeight);
            }}
            onClick={open}
          />
        )}
      </Item>
    </Block>
  );
};
