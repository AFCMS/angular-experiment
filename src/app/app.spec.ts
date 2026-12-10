import { TestBed } from '@angular/core/testing';
import { App } from './app';

describe('App', () => {
  it('renders the relay shell without cells', async () => {
    await TestBed.configureTestingModule({ imports: [App] }).compileComponents();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('main h1')?.textContent).toBe('Kafka relay');
  });
});
